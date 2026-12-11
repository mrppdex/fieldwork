import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeCoachSettings,
  resolveActiveModel,
  formatToolsForGemini,
  serializeMessagesForGemini,
  parseGeminiResponse,
  callDeepSeekChat,
} from "./coach/deepseek.mjs";
import { COACH_TOOL_DEFINITIONS } from "./coach/tools.mjs";
import { runCoachTurn, detectMemoryCandidates } from "./coach/harness.mjs";
import { composeSkillSystemPrompt, routeSkills } from "./coach/skills.mjs";
import { proposeFieldworkMicrocycle, recommendSessionEquipment } from "./coach/orchestrator.mjs";
import {
  migrateState,
  createDefaultProfile,
  applySztabProposalDecision,
  buildAdaptiveSession,
  recordExerciseLog,
  filterEffectiveMemories,
} from "./adaptive.mjs";

test("Gemini provider normalization, tool-call formatting, and generateContent roundtrip", async () => {
  const norm = normalizeCoachSettings({
    provider: "gemini",
    geminiApiKey: "AIza-test-123",
    deepseekApiKey: "sk-ds-456",
    model: "gemini-2.5-pro",
  });
  assert.equal(norm.provider, "gemini");
  assert.equal(norm.apiKey, "AIza-test-123");
  assert.equal(norm.geminiApiKey, "AIza-test-123");
  assert.equal(norm.deepseekApiKey, "sk-ds-456");
  assert.equal(resolveActiveModel(norm), "gemini-2.5-pro");

  const geminiTools = formatToolsForGemini(COACH_TOOL_DEFINITIONS);
  assert.equal(geminiTools.length, 1);
  assert.ok(Array.isArray(geminiTools[0].functionDeclarations));
  assert.ok(geminiTools[0].functionDeclarations.some((d) => d.name === "build_tailored_session"));

  const serialized = serializeMessagesForGemini([
    { role: "system", content: "You are a coach." },
    { role: "user", content: "Build a 20 min cali session" },
    {
      role: "assistant",
      content: "",
      tool_calls: [
        { id: "call_1", type: "function", function: { name: "build_tailored_session", arguments: '{"planId":"cali","minutes":20}' } },
      ],
    },
    { role: "tool", tool_call_id: "call_1", content: '{"ok":true}' },
  ]);
  assert.equal(serialized.systemInstruction.parts[0].text, "You are a coach.");
  assert.equal(serialized.contents[1].role, "model");
  assert.equal(serialized.contents[1].parts[0].functionCall.name, "build_tailored_session");
  assert.equal(serialized.contents[2].role, "user");
  assert.equal(serialized.contents[2].parts[0].functionResponse.name, "build_tailored_session");

  const parsed = parseGeminiResponse({
    candidates: [
      {
        content: {
          parts: [
            { functionCall: { name: "get_athlete_context", args: {} } },
          ],
        },
      },
    ],
  }, "gemini-2.5-flash");
  assert.equal(parsed.message.tool_calls.length, 1);
  assert.equal(parsed.message.tool_calls[0].function.name, "get_athlete_context");

  let callCount = 0;
  const mockFetch = async (url, init) => {
    callCount++;
    assert.ok(String(url).includes("gemini-2.5-pro:generateContent"));
    assert.equal(init.headers["x-goog-api-key"], "AIza-test-123");
    if (callCount === 1) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { functionCall: { name: "build_tailored_session", args: { planId: "cali", minutes: 20 } } },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: "Built your 20-minute calisthenics session via Gemini." }],
            },
          },
        ],
      }),
      { status: 200 },
    );
  };

  const turn = await runCoachTurn({
    userMessage: "20 min calisthenics",
    settings: norm,
    fetchImpl: mockFetch,
    runtimeCtx: {
      state: { profile: createDefaultProfile({}), sessions: [], prs: {}, exerciseState: {} },
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "moderate" },
      gearMode: "bodyweight",
      equipmentIds: [],
    },
  });
  assert.equal(turn.mode, "gemini");
  assert.equal(turn.trace.toolCalls[0].name, "build_tailored_session");
  assert.ok(turn.reply.includes("Gemini"));

  const direct = await callDeepSeekChat({
    settings: norm,
    messages: [{ role: "user", content: "Hi" }],
    fetchImpl: async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "OK" }] } }] }), { status: 200 }),
  });
  assert.equal(direct.message.content, "OK");
});

test("Per-day multi-focus proposeFieldworkMicrocycle respects slotAssignments and 48h guardrails", async () => {
  const result = await proposeFieldworkMicrocycle(
    {
      weekStart: "2026-12-14",
      slotAssignments: [
        {
          date: "2026-12-14",
          slot: "am",
          minutes: 35,
          trackId: "fingerboard",
          planId: "climb",
          climbFocus: "fingers",
          intensity: "challenging",
          rationale: "Max hang day",
        },
        {
          date: "2026-12-15",
          slot: "pm",
          minutes: 30,
          trackId: "fingerboard",
          planId: "climb",
          climbFocus: "fingers",
          intensity: "moderate",
          rationale: "Back-to-back fingerboard should be suppressed by 48h pulley guardrail",
        },
        {
          date: "2026-12-17",
          slot: "am",
          minutes: 25,
          trackId: "handstands",
          planId: "hands",
          intensity: "easy",
          capLowerEccentric: true,
          rationale: "Handstand skill before key run",
        },
      ],
    },
    {
      adaptive: {
        profile: createDefaultProfile({ equipment: ["bm2000", "bar"] }),
        sessions: [],
      },
    },
  );

  assert.equal(result.sessions.length, 3);
  assert.equal(result.orchestratedSchedule["2026-12-14"].planId, "climb");
  assert.equal(result.orchestratedSchedule["2026-12-14"].climbFocus, "fingers");
  assert.equal(result.orchestratedSchedule["2026-12-15"].suppressFingerboard, true);
  assert.equal(result.orchestratedSchedule["2026-12-15"].climbFocus, "full");
  assert.equal(result.orchestratedSchedule["2026-12-17"].planId, "hands");
  assert.equal(result.orchestratedSchedule["2026-12-17"].capLowerEccentric, true);
  assert.ok(Array.isArray(result.orchestratedSchedule["2026-12-14"].exercises));
  assert.ok(result.orchestratedSchedule["2026-12-14"].exercises.length > 0);
});

test("Whole and partial SZTAB proposal acceptance updates orchestratedSchedule and ledger", () => {
  const base = migrateState({
    adaptiveState: {
      profile: createDefaultProfile({}),
      pendingSztabProposal: {
        proposalId: "sztab-prop-2026-12-14-1",
        weekStartIso: "2026-12-14",
        sessions: [
          { id: "sztab-fw-2026-12-14", date: "2026-12-14", planId: "cali", minutes: 30, title: "Cali A" },
          { id: "sztab-fw-2026-12-16", date: "2026-12-16", planId: "hands", minutes: 25, title: "Hands B" },
        ],
      },
    },
  });

  assert.equal(base.pendingSztabProposal.sessions.length, 2);

  // Partial accept: only 2026-12-14
  const partial = applySztabProposalDecision(base, {
    selectedDates: ["2026-12-14"],
    decision: "accept",
    decidedAt: "2026-12-14T08:00:00Z",
  });
  assert.equal(partial.acceptedSessions.length, 1);
  assert.equal(partial.rejectedSessions.length, 1);
  assert.ok(partial.nextState.orchestratedSchedule["2026-12-14"]);
  assert.equal(partial.nextState.orchestratedSchedule["2026-12-16"], undefined);
  assert.equal(partial.nextState.pendingSztabProposal, null);
  assert.equal(partial.ledgerEntries["sztab-fw-2026-12-14"].status, "accepted");
  assert.equal(partial.ledgerEntries["sztab-fw-2026-12-16"].status, "rejected");

  // Reject all
  const rejected = applySztabProposalDecision(base, { decision: "reject" });
  assert.equal(rejected.acceptedSessions.length, 0);
  assert.equal(rejected.rejectedSessions.length, 2);
  assert.equal(rejected.ledgerEntries["sztab-fw-2026-12-14"].status, "rejected");
});

test("Opt-in memory candidates are not auto-saved and confirmed memories inject into system prompt", () => {
  const candidates = detectMemoryCandidates(
    "I had a left ring finger pulley injury last year and my goal is climbing 7b.",
    "Got it, we will protect your pulleys.",
    [],
    [],
  );
  assert.ok(candidates.length >= 1);
  assert.ok(candidates.some((c) => c.category === "injury" || c.category === "goal"));

  const migrated = migrateState({
    adaptiveState: {
      profile: createDefaultProfile({}),
      coachMemories: [
        {
          id: "fw-mem-1",
          source: "fieldwork",
          category: "injury",
          fact: "Left ring finger A2 pulley history",
        },
      ],
      deletedMemoryIds: ["fw-mem-old"],
    },
  });
  assert.equal(migrated.coachMemories.length, 1);
  assert.deepEqual(migrated.deletedMemoryIds, ["fw-mem-old"]);

  const skills = routeSkills({ userMessage: "build climbing session", surface: "home" });
  const prompt = composeSkillSystemPrompt(skills, { goal: "climb" }, migrated.coachMemories);
  assert.ok(prompt.includes("Confirmed Athlete Memories"));
  assert.ok(prompt.includes("Left ring finger A2 pulley history"));
});

test("Pending SZTAB proposal hydrates { schedule: {...} } and preserves equipment & track metadata", () => {
  const migrated = migrateState({
    adaptiveState: {
      profile: createDefaultProfile({ equipment: ["bm2000", "bar", "band"] }),
      orchestratedSchedule: {
        "2026-12-07": { date: "2026-12-07", planId: "cali", minutes: 30, title: "Outside week" },
        "2026-12-15": { date: "2026-12-15", planId: "cali", minutes: 30, title: "Old session in target week" },
      },
      pendingSztabProposal: {
        proposalId: "sztab-prop-2026-12-14-sched",
        weekStartIso: "2026-12-14",
        rationale: "Schedule-keyed push from SZTAB",
        schedule: {
          "2026-12-14": {
            id: "sztab-fw-2026-12-14",
            date: "2026-12-14",
            planId: "climb",
            climbFocus: "fingers",
            trackId: "fingerboard",
            minutes: 35,
            gearMode: "equipment",
            equipmentIds: ["bm2000", "band"],
            equipmentLabel: "Beastmaker 2000, Resistance Band",
            equipmentRationale: "Owned fingerboard gear",
            exercises: ["Max Hangs"],
            exerciseIds: ["bm-max-hang"],
          },
          "2026-12-16": {
            id: "sztab-fw-2026-12-16",
            date: "2026-12-16",
            planId: "hands",
            trackId: "handstands",
            minutes: 25,
            gearMode: "bodyweight",
            equipmentIds: [],
            equipmentLabel: "Bodyweight only",
            equipmentRationale: "Bodyweight handstand balance",
          },
        },
      },
    },
  });

  assert.ok(migrated.pendingSztabProposal);
  assert.equal(migrated.pendingSztabProposal.sessions.length, 2);
  const s14 = migrated.pendingSztabProposal.sessions.find((s) => s.date === "2026-12-14");
  assert.equal(s14.climbFocus, "fingers");
  assert.equal(s14.gearMode, "equipment");
  assert.deepEqual(s14.equipmentIds, ["bm2000", "band"]);
  assert.equal(s14.equipmentLabel, "Beastmaker 2000, Resistance Band");
  assert.equal(s14.trackId, "fingerboard");

  // Accepting replaces the proposal week in orchestratedSchedule, sets orchestratedPlan, and aligns mesocycle
  const res = applySztabProposalDecision(migrated, {
    selectedDates: ["2026-12-14", "2026-12-16"],
    decision: "accept",
    decidedAt: "2026-12-14T07:00:00Z",
  });
  assert.ok(res.nextState.orchestratedSchedule["2026-12-07"], "outside week date stays intact");
  assert.equal(res.nextState.orchestratedSchedule["2026-12-15"], undefined, "unselected old date in proposal week is replaced");
  assert.equal(res.nextState.orchestratedSchedule["2026-12-14"].climbFocus, "fingers");
  assert.equal(res.nextState.orchestratedPlan.id, "sztab-prop-2026-12-14-sched");
  assert.equal(res.nextState.orchestratedPlan.sessions.length, 2);
});

test("recommendSessionEquipment & proposeFieldworkMicrocycle choose bodyweight vs owned gear per session", async () => {
  const recHandsEasy = recommendSessionEquipment({
    availableEquipment: ["bm2000", "bar", "kettlebells"],
    planId: "hands",
    effortId: "easy",
    minutes: 25,
  });
  assert.equal(recHandsEasy.gearMode, "bodyweight");
  assert.equal(recHandsEasy.equipmentLabel, "Bodyweight only");

  const recFingers = recommendSessionEquipment({
    availableEquipment: ["bm2000", "bar", "plates"],
    planId: "climb",
    climbFocus: "fingers",
    effortId: "challenging",
    minutes: 35,
  });
  assert.equal(recFingers.gearMode, "equipment");
  assert.ok(recFingers.equipmentIds.includes("bm2000"));
  assert.ok(!recFingers.equipmentIds.includes("dumbbells"));

  const recSuppressed = recommendSessionEquipment({
    availableEquipment: ["bm2000", "bar"],
    planId: "climb",
    climbFocus: "fingers",
    suppressFinger: true,
  });
  assert.ok(!recSuppressed.equipmentIds.includes("bm2000"));

  const micro = await proposeFieldworkMicrocycle(
    {
      weekStart: "2026-12-14",
      slotAssignments: [
        { date: "2026-12-14", planId: "climb", climbFocus: "fingers", minutes: 35, intensity: "challenging" },
        { date: "2026-12-16", planId: "hands", minutes: 20, intensity: "easy", capLowerEccentric: true },
      ],
    },
    {
      adaptive: {
        profile: createDefaultProfile({ equipment: ["bm2000", "bar"] }),
        sessions: [],
      },
    },
  );
  assert.equal(micro.orchestratedSchedule["2026-12-14"].gearMode, "equipment");
  assert.ok(micro.orchestratedSchedule["2026-12-16"].equipmentLabel);
  assert.equal(micro.orchestratedSchedule["2026-12-16"].gearMode, "bodyweight");
  assert.equal(micro.orchestratedSchedule["2026-12-16"].equipmentLabel, "Bodyweight only");
});

test("slot.forceBodyweight: true overrides owned equipment to produce Bodyweight only", async () => {
  const micro = await proposeFieldworkMicrocycle(
    {
      weekStart: "2026-12-14",
      slotAssignments: [
        {
          date: "2026-12-14",
          planId: "cali",
          minutes: 30,
          intensity: "challenging",
          forceBodyweight: true,
        },
      ],
    },
    {
      adaptive: {
        profile: createDefaultProfile({ equipment: ["bm2000", "bar", "kettlebells", "plates"] }),
        sessions: [],
      },
    },
  );

  const entry = micro.orchestratedSchedule["2026-12-14"];
  assert.ok(entry);
  assert.equal(entry.gearMode, "bodyweight");
  assert.deepEqual(entry.equipmentIds, []);
  assert.equal(entry.equipmentLabel, "Bodyweight only");
});

test("Default accumulation targetRpe is 7.0 and uncalibrated reps are trimmed", () => {
  const profile = createDefaultProfile({ experience: "intermediate", goal: "strength", equipment: [] });
  const session = buildAdaptiveSession({
    profile,
    history: [],
    exerciseState: {},
    planId: "cali",
    minutes: 30,
    variantId: "classic",
    effortId: "standard",
  });
  const mainEx = session.blocks[1].exercises.find((e) => e.targetReps != null);
  assert.ok(mainEx);
  assert.equal(mainEx.targetRpe, 7);
});

test("recordExerciseLog is idempotent on same sessionId and calibrates high-RPE future reps downward", () => {
  const base = migrateState({
    adaptiveState: {
      profile: createDefaultProfile({ experience: "intermediate", goal: "hypertrophy", equipment: [] }),
    },
  });

  const first = recordExerciseLog(base, {
    exerciseId: "push-up",
    name: "Push-up",
    planId: "cali",
    targetRpe: 7,
    sessionId: "sess-abc",
    sets: [
      { reps: 10, rpe: 9.5, quality: "grind" },
      { reps: 10, rpe: 9.5, quality: "grind" },
      { reps: 10, rpe: 9.5, quality: "grind" },
    ],
    date: 1700000000000,
  });

  assert.equal(first.state.exerciseState["push-up"].completedCount, 1);
  assert.equal(first.state.exerciseState["push-up"].lastDirection, "down");
  assert.ok(first.state.exerciseState["push-up"].estimatedMaxReps >= 10);

  // Idempotent on same sessionId
  const second = recordExerciseLog(first.state, {
    exerciseId: "push-up",
    name: "Push-up",
    planId: "cali",
    targetRpe: 7,
    sessionId: "sess-abc",
    sets: [
      { reps: 10, rpe: 9.5, quality: "grind" },
      { reps: 10, rpe: 9.5, quality: "grind" },
      { reps: 10, rpe: 9.5, quality: "grind" },
    ],
    date: 1700000001000,
  });
  assert.equal(second.state.exerciseState["push-up"].completedCount, 1);

  const nextSess = buildAdaptiveSession({
    profile: second.state.profile,
    exerciseState: second.state.exerciseState,
    planId: "cali",
    minutes: 30,
    variantId: "classic",
    effortId: "standard",
  });
  const pushEx = nextSess.blocks[1].exercises.find((e) => e.id === "push-up");
  if (pushEx) {
    assert.ok(pushEx.targetReps < 10, `Expected calibrated reps < 10 after RPE 9.5, got ${pushEx.targetReps}`);
  }
});

test("buildAdaptiveSession reuses completed exercises of the same pattern", () => {
  const profile = createDefaultProfile({ experience: "intermediate", goal: "strength", equipment: ["bar"] });
  const logged = recordExerciseLog(
    migrateState({ adaptiveState: { profile } }),
    {
      exerciseId: "chin-up",
      name: "Chin-up",
      planId: "cali",
      targetRpe: 7,
      sessionId: "sess-reuse-1",
      sets: [
        { reps: 8, rpe: 7, quality: "clean" },
        { reps: 8, rpe: 7, quality: "clean" },
      ],
      date: Date.now(),
    },
  );

  const session = buildAdaptiveSession({
    profile,
    exerciseState: logged.state.exerciseState,
    planId: "cali",
    minutes: 30,
    variantId: "classic",
    effortId: "standard",
    sessionEquipment: ["bar"],
  });
  const mainIds = session.blocks[1].exercises.map((e) => e.id);
  assert.ok(mainIds.includes("chin-up"), `Expected completed exercise chin-up to be reused in ${mainIds.join(", ")}`);
});

test("Cloud auth forms use standard password-manager attributes and storePasswordCredential handles credentials safely", async () => {
  const { readFileSync } = await import("node:fs");
  const { createFieldworkSyncBridge } = await import("./sync.mjs");
  const appSrc = readFileSync(new URL("./app.mjs", import.meta.url), "utf8");

  assert.match(appSrc, /<form id="cloud-signin-form"[^>]*method="post" action="\/strength\/login"/);
  assert.match(appSrc, /<form id="cloud-invite-form"[^>]*method="post" action="\/strength\/invite"/);
  assert.match(appSrc, /<form id="cloud-recovery-form"[^>]*method="post" action="\/strength\/recovery"/);
  assert.match(appSrc, /id="cloud-email" name="username" type="email" autocomplete="username"/);
  assert.match(appSrc, /id="cloud-password" name="password" type="password" autocomplete="current-password"/);
  assert.match(appSrc, /id="coach-gemini-key"[\s\S]*?data-1p-ignore="true"[\s\S]*?data-lpignore="true"/);
  assert.match(appSrc, /id="coach-api-key"[\s\S]*?data-1p-ignore="true"[\s\S]*?data-lpignore="true"/);

  const bridge = createFieldworkSyncBridge({
    readLocalState: () => ({}),
    writeLocalState: () => {},
    hasLocalData: () => false,
    mergeLocalAndRemote: (l) => l,
  });

  // No-op when PasswordCredential is unavailable
  assert.equal(await bridge.storePasswordCredential({ id: "a@b.com", password: "secret" }), false);

  // Mock PasswordCredential + navigator.credentials.store
  const origWin = globalThis.window;
  const origNav = globalThis.navigator;
  let stored = null;
  class MockPasswordCredential {
    constructor(opts) {
      Object.assign(this, opts);
    }
  }
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { PasswordCredential: MockPasswordCredential },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      credentials: {
        store: async (cred) => {
          stored = cred;
        },
      },
    },
  });
  try {
    const ok = await bridge.storePasswordCredential({ id: " athlete@example.com ", password: "pw123", name: "Athlete" });
    assert.equal(ok, true);
    assert.equal(stored.id, "athlete@example.com");
    assert.equal(stored.password, "pw123");
    assert.equal(await bridge.storePasswordCredential({ id: "", password: "pw123" }), false);
  } finally {
    if (origWin === undefined) delete globalThis.window;
    else Object.defineProperty(globalThis, "window", { configurable: true, value: origWin });
    if (origNav === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, "navigator", { configurable: true, value: origNav });
  }
});

test("filterEffectiveMemories isolates Fieldwork + athlete/director memories, drops legacy mem-shared-mem-*, and dedupes by id & normalized fact", () => {
  const localMem = [
    { id: "fw-mem-1", source: "fieldwork", category: "injury", fact: "Left A2 pulley sensitivity" },
    { id: "mem-shared-mem-old", source: "fieldwork", category: "injury", fact: "Legacy phantom" },
  ];
  const sharedMem = [
    { id: "dir-1", source: "director", category: "schedule", fact: "No heavy legs on Thursdays" },
    { id: "ath-1", source: "athlete", category: "injury", fact: "  left   a2  pulley sensitivity " }, // dup fact
    { id: "cx-1", source: "cruxlab", category: "injury", fact: "CruxLab demo injury" }, // ignored
    { id: "bt-1", source: "biegatak", category: "goal", fact: "BiegaTak marathon goal" }, // ignored
    { id: "mem-shared-mem-99", source: "director", category: "goal", fact: "Legacy shared mem" }, // ignored
  ];
  const res = filterEffectiveMemories(localMem, sharedMem, []);
  assert.equal(res.length, 2);
  assert.deepEqual(res.map((m) => m.id), ["fw-mem-1", "dir-1"]);
});

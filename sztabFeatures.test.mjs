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
import { proposeFieldworkMicrocycle } from "./coach/orchestrator.mjs";
import {
  migrateState,
  createDefaultProfile,
  applySztabProposalDecision,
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

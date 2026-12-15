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
import { runCoachTurn } from "./coach/harness.mjs";
import {
  migrateState,
  createDefaultProfile,
  materializePlannedMicrocycle,
  normalizeCoachScheduleBlocks,
  filterEffectiveMemories,
} from "./adaptive.mjs";
import { normalizeFieldworkSessionToLoadEvent } from "./coach/crossApp.mjs";
import { getExercisePrescription } from "./engine.mjs";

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
  assert.equal(geminiTools[0].functionDeclarations.some((d) => d.name === "leave_peer_coach_note"), false);
  assert.equal(geminiTools[0].functionDeclarations.some((d) => d.name === "acknowledge_peer_coach_note"), false);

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

  const parsed = parseGeminiResponse(
    {
      candidates: [
        {
          content: {
            parts: [{ functionCall: { name: "get_athlete_context", args: {} } }],
          },
        },
      ],
    },
    "gemini-2.5-flash",
  );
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
                parts: [{ functionCall: { name: "build_tailored_session", args: { planId: "cali", minutes: 20 } } }],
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

test("sanitizeScheduleEntry preserves MCP coach metadata without 'sztab' clobber and materializePlannedMicrocycle works without sztab gate", () => {
  const migrated = migrateState({
    adaptiveState: {
      profile: createDefaultProfile({ primaryPlan: "climb", equipment: ["bar", "bm1000"] }),
      orchestratedPlan: {
        id: "mcp-plan-2026-12-14",
        origin: "coach",
        orchestratedBy: "mcp",
        targetRpe: 8,
        weeks: [
          {
            week: 1,
            days: [
              { dayIndex: 0, dayLabel: "Mon", isRest: false, planId: "climb", climbFocus: "fingers", minutes: 40, variantId: "classic" },
              { dayIndex: 1, dayLabel: "Tue", isRest: true },
              { dayIndex: 2, dayLabel: "Wed", isRest: false, planId: "cali", minutes: 35, variantId: "classic" },
            ],
          },
        ],
      },
      orchestratedSchedule: {
        "2026-12-14": {
          date: "2026-12-14",
          planId: "climb",
          climbFocus: "fingers",
          minutes: 40,
          origin: "coach",
          orchestratedBy: "mcp",
          ownership: "coach",
          targetRpe: 8.5,
          status: "planned",
          exerciseIds: ["bm-max-20mm", "pullup-weighted"],
        },
        "2026-12-15": {
          date: "2026-12-15",
          planId: "cali",
          status: "cancelled",
          isRest: true,
          origin: "coach",
          orchestratedBy: "mcp",
        },
      },
    },
  });

  const entry = migrated.orchestratedSchedule["2026-12-14"];
  assert.equal(entry.origin, "coach");
  assert.equal(entry.orchestratedBy, "mcp");
  assert.equal(entry.ownership, "coach");
  assert.equal(entry.targetRpe, 8.5);
  assert.equal(entry.status, "planned");
  assert.equal(entry.title, "CLIMB Session");
  assert.equal(entry.title.includes("SZTAB"), false);

  const cancelled = migrated.orchestratedSchedule["2026-12-15"];
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.isRest, true);

  const micro = materializePlannedMicrocycle(migrated, {
    weekNumber: 1,
    now: Date.parse("2026-12-14T12:00:00Z"),
  });
  assert.equal(micro.days[0].planId, "climb");
  assert.equal(micro.days[0].climbFocus, "fingers");
  assert.equal(micro.days[1].isRest, true);
  assert.equal(micro.days[2].planId, "cali");
});

test("getExercisePrescription returns full prescription when passed exercise ID string", () => {
  const rx = getExercisePrescription("bm-repeaters", 540, "Beastmaker 1000", "7a", 70);
  assert.ok(rx, "expected prescription object for bm-repeaters");
  assert.ok(rx.dose && typeof rx.dose === "string", "expected dose string");
  assert.ok(rx.intervals && rx.intervals.workSec > 0, "expected hang intervals");
});

test("filterEffectiveMemories keeps local coachMemories and deletedMemoryIds tombstones without shared memory merge", () => {
  const effective = filterEffectiveMemories(
    [
      { id: "m1", fact: "Keep left shoulder warm-up extra long", source: "fieldwork" },
      { id: "m2", fact: "Old deleted note", source: "fieldwork" },
    ],
    ["m2"],
  );
  assert.equal(effective.length, 1);
  assert.equal(effective[0].id, "m1");
});

test("DeepSeek BYOK and local deterministic fallback work in runCoachTurn without SZTAB tag", async () => {
  const localTurn = await runCoachTurn({
    userMessage: "What is my coach plan for this week?",
    surface: "plan",
    runtimeCtx: {
      state: {
        profile: createDefaultProfile({ primaryPlan: "climb" }),
        sessions: [],
        prs: {},
        exerciseState: {},
        orchestratedPlan: { origin: "coach", orchestratedBy: "mcp", priorityTier: "primary_peak" },
      },
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "climb", minutes: 35, variantId: "classic", effortId: "moderate" },
      gearMode: "bodyweight",
      equipmentIds: [],
    },
  });
  assert.equal(localTurn.mode, "local");
  assert.equal(localTurn.reply.includes("[Sztab:"), false);
  assert.ok(localTurn.reply.includes("Week"));
});

test("normalizeCoachScheduleBlocks supports explicit blocks (circuit + straight-set) and fw-2026-12-15 stopgap grouping", () => {
  const explicit = normalizeCoachScheduleBlocks({
    blocks: [
      {
        id: "b-circuit",
        name: "Upper Circuit",
        rounds: 3,
        restSecBetweenRounds: 90,
        exercises: [
          { exerciseId: "pullup-weighted", reps: 6, loadKg: 15, rirTarget: 2 },
          { exerciseId: "bar-dip", reps: 10, rirTarget: 2 },
        ],
      },
      {
        id: "b-straight",
        name: "Straight Set Core",
        rounds: 4,
        restSecBetweenRounds: 60,
        exercises: [{ exerciseId: "hanging-knee-to-bar", reps: 12, rirTarget: 1 }],
      },
    ],
  });
  assert.equal(explicit.length, 2);
  assert.equal(explicit[0].rounds, 3);
  assert.equal(explicit[0].restSecBetweenRounds, 90);
  assert.equal(explicit[0].exercises.length, 2);
  assert.equal(explicit[1].rounds, 4);
  assert.equal(explicit[1].exercises.length, 1);

  const stopgap = normalizeCoachScheduleBlocks({
    exercisePrescriptions: [
      { exerciseId: "pullup-weighted", blockName: "Strength", sets: 3, reps: 5, loadKg: 20 },
      { exerciseId: "bar-dip", blockName: "Strength", sets: 3, reps: 8 },
      { exerciseId: "kb-rdl", blockName: "Accessory", sets: 2, reps: 10, loadKg: 24 },
      { exerciseId: "forearm-plank", blockName: "Accessory", sets: 4, holdSec: 45 },
    ],
  });
  assert.equal(stopgap.length, 3);
  assert.equal(stopgap[0].rounds, 3);
  assert.equal(stopgap[0].exercises.length, 2);
  assert.equal(stopgap[1].rounds, 2);
  assert.equal(stopgap[1].exercises.length, 1);
  assert.equal(stopgap[2].rounds, 4);
  assert.equal(stopgap[2].exercises.length, 1);
});

test("normalizeFieldworkSessionToLoadEvent preserves planned slot linking metadata and blocksCompleted", () => {
  const ev = normalizeFieldworkSessionToLoadEvent(
    {
      id: "sess-planned-1",
      date: Date.UTC(2026, 11, 15, 10, 0, 0),
      seconds: 2100,
      plan: "cali",
      title: "Upper Strength & Core",
      completionSource: "planned_session",
      plannedDate: "2026-12-15",
      plannedSessionId: "fw-2026-12-15",
      blocksCompleted: [{ blockName: "Upper Circuit", plannedRounds: 3, completedRounds: 2, restSecBetweenRounds: 90 }],
      sessionRpe: 8,
    },
    {},
  );
  assert.ok(ev.summary.includes("Upper Strength & Core"));
  assert.equal(ev.metadata.title, "Upper Strength & Core");
  assert.equal(ev.metadata.completionSource, "planned_session");
  assert.equal(ev.metadata.plannedDate, "2026-12-15");
  assert.equal(ev.metadata.plannedSessionId, "fw-2026-12-15");
  assert.equal(ev.metadata.blocksCompleted.length, 1);
  assert.equal(ev.metadata.blocksCompleted[0].completedRounds, 2);
});

test("migrateState preserves description, exercises, exerciseIds, and exercisePrescriptions on orchestratedSchedule (#89)", () => {
  const migrated = migrateState({
    adaptiveState: {
      version: 2,
      profile: createDefaultProfile({ primaryPlan: "climb" }),
      orchestratedSchedule: {
        "2026-12-16": {
          date: "2026-12-16",
          planId: "climb",
          climbFocus: "full",
          minutes: 45,
          origin: "coach",
          orchestratedBy: "strength",
          title: "W8 Max Strength + Fingers",
          description: "4x5 weighted pull-ups + 4x10s max hang on 20mm.",
          exercises: [
            "Strict pull-up — 4×5 @ +10 kg (RIR 2)",
            "Max hang (20 mm) — 4×10s @ +10 kg (RIR 2)",
          ],
          exerciseIds: ["strict-pull-up", "bm-max-hang"],
          exercisePrescriptions: [
            {
              exerciseId: "strict-pull-up",
              name: "Strict pull-up",
              sets: 4,
              reps: 5,
              loadKg: 10,
              rirTarget: 2,
              blockName: "Main",
              notes: "Full deadhang start",
            },
            {
              exerciseId: "bm-max-hang",
              name: "Max hang (20 mm)",
              sets: 4,
              holdSec: 10,
              loadKg: 10,
              rirTarget: 2,
              blockName: "Fingers",
            },
          ],
        },
      },
    },
  });

  const entry = migrated.orchestratedSchedule["2026-12-16"];
  assert.equal(entry.description, "4x5 weighted pull-ups + 4x10s max hang on 20mm.");
  assert.deepEqual(entry.exerciseIds, ["strict-pull-up", "bm-max-hang"]);
  assert.equal(entry.exercises.length, 2);
  assert.equal(entry.exercisePrescriptions.length, 2);
  assert.equal(entry.exercisePrescriptions[0].loadKg, 10);
  assert.equal(entry.exercisePrescriptions[0].notes, "Full deadhang start");
  assert.equal(entry.exercisePrescriptions[1].holdSec, 10);
});

test("materializePlannedMicrocycle aligns expired wave to current week MCP schedule and resolves MCP exerciseIds", () => {
  const nowMs = Date.parse("2026-12-15T12:00:00Z"); // Tue of week 2026-12-14..2026-12-20
  const expiredStartMs = Date.parse("2026-10-05T00:00:00Z");
  const state = migrateState({
    now: nowMs,
    adaptiveState: {
      profile: createDefaultProfile({ primaryPlan: "cali", equipment: ["bar", "kettlebells"] }),
      mesocycle: {
        id: "old-wave",
        name: "Old Wave",
        startDate: expiredStartMs,
        currentWeek: 5,
        weeks: [1, 2, 3, 4, 5].map((w) => ({
          week: w,
          phase: "accumulation",
          phaseName: "Accumulation",
          volumeFactor: 1.0,
          focusNote: "Base",
          days: [0, 1, 2, 3, 4, 5, 6].map((d) => ({
            dayIndex: d,
            dayLabel: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d],
            isRest: d % 2 === 1,
            planId: "cali",
            minutes: 30,
          })),
        })),
      },
      orchestratedSchedule: {
        "2026-12-15": {
          date: "2026-12-15",
          planId: "cali",
          minutes: 45,
          origin: "coach",
          orchestratedBy: "strength",
          title: "MCP Tue Pull & Hinge",
          exerciseIds: ["strict-pull-up", "kb-goblet-squat"],
          exercisePrescriptions: [
            { exerciseId: "strict-pull-up", sets: 4, reps: 6, loadKg: 10 },
            { exerciseId: "kb-goblet-squat", sets: 3, reps: 10, loadKg: 16 },
          ],
        },
      },
    },
  });

  const micro = materializePlannedMicrocycle(state, { weekNumber: 5, now: nowMs });
  assert.equal(micro.weekStartIso, "2026-12-14");
  assert.equal(micro.weekEndIso, "2026-12-20");
  const tue = micro.days[1];
  assert.equal(tue.date, "2026-12-15");
  assert.equal(tue.isRest, false);
  assert.equal(tue.title, "MCP Tue Pull & Hinge");
  assert.deepEqual(tue.plannedStations.map((s) => s.id), ["strict-pull-up", "kb-goblet-squat"]);
  assert.equal(tue.plannedStations[0].targetLoadKg, 10);
});

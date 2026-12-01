import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEEPSEEK_MODELS,
  normalizeCoachSettings,
  resolveActiveModel,
  getModelDisplayLabel,
  callDeepSeekChat,
  testDeepSeekConnection,
} from "./coach/deepseek.mjs";
import { routeSkills, composeSkillSystemPrompt } from "./coach/skills.mjs";
import { validateAndRepairTailoring, isFingerHangExercise } from "./coach/validator.mjs";
import { executeCoachTool } from "./coach/tools.mjs";
import { runCoachTurn, generateCoachProgressDigest, buildLocalPostSessionDebrief } from "./coach/harness.mjs";
import { createDefaultProfile, computeDashboardStats } from "./adaptive.mjs";
import { getExerciseById } from "./engine.mjs";

describe("AI Coach Harness, Skills, Validator & DeepSeek Client", () => {
  it("supports deepseek-flash, deepseek-v4-pro, deepseek-chat, deepseek-reasoner, and custom models", () => {
    assert.ok(DEEPSEEK_MODELS.some((m) => m.id === "deepseek-flash"));
    assert.ok(DEEPSEEK_MODELS.some((m) => m.id === "deepseek-v4-pro"));

    const def = normalizeCoachSettings({});
    assert.equal(def.model, "deepseek-flash");
    assert.equal(resolveActiveModel(def), "deepseek-flash");
    assert.equal(getModelDisplayLabel(def), "Flash");

    const pro = normalizeCoachSettings({ apiKey: "sk-test", model: "deepseek-v4-pro" });
    assert.equal(resolveActiveModel(pro), "deepseek-v4-pro");
    assert.equal(getModelDisplayLabel(pro), "V4 Pro");

    const cust = normalizeCoachSettings({ model: "custom", customModel: "deepseek-v4-custom" });
    assert.equal(resolveActiveModel(cust), "deepseek-v4-custom");
    assert.equal(getModelDisplayLabel(cust), "deepseek-v4-custom");
  });

  it("routes all 6 modular coaching skills cleanly based on intent and surface", () => {
    const onboarding = routeSkills({
      userMessage: "I am new, help me start",
      context: { totalSessions: 0 },
      surface: "home",
    });
    assert.ok(onboarding.some((s) => s.id === "onboarding"));
    assert.ok(onboarding.some((s) => s.id === "session_architect"));

    const triage = routeSkills({
      userMessage: "My fingers and elbow are sore and I slept poorly",
      context: { totalSessions: 5, planId: "fingers", equipment: ["bm1000"] },
      surface: "home",
    });
    assert.ok(triage.some((s) => s.id === "readiness_triage"));
    assert.ok(triage.some((s) => s.id === "tendon_safety"));

    const live = routeSkills({
      userMessage: "This hurts my shoulder, swap it",
      context: { totalSessions: 3 },
      surface: "player",
    });
    assert.ok(live.some((s) => s.id === "live_autoregulation"));

    const prog = routeSkills({
      userMessage: "How is my progress and streak?",
      context: { totalSessions: 10 },
      surface: "progress",
    });
    assert.ok(prog.some((s) => s.id === "progress_analyst"));

    const sysPrompt = composeSkillSystemPrompt(triage, { goal: "climb", minutes: 30 });
    assert.match(sysPrompt, /Readiness & Recovery Triage/);
    assert.match(sysPrompt, /Finger & Tendon Safety/);
  });

  it("validates and repairs unknown exercise IDs, unavailable gear, soreness >= 2, and tendon guardrails", () => {
    const now = Date.now();
    const state = {
      profile: createDefaultProfile({ primaryPlan: "fingers", gear: ["bm1000"] }),
      sessions: [
        // 2 finger sessions in last 48h -> tendon guardrail active!
        { date: now - 12 * 3600_000, plan: "fingers", seconds: 1800, exercises: [{ id: "bm-max-hang", sets: [{ holdSec: 10 }] }] },
        { date: now - 36 * 3600_000, plan: "climb", seconds: 1800, exercises: [{ id: "bm-density-hang", sets: [{ holdSec: 20 }] }] },
      ],
    };

    const fakeSession = {
      planId: "fingers",
      minutes: 30,
      blocks: [
        { exercises: [{ id: "arm-circles", name: "Arm circles", gear: "Bodyweight", seconds: 60 }] },
        {
          exercises: [
            { id: "not-a-real-exercise-id", name: "Fake", gear: "Bodyweight", seconds: 180 },
            { id: "bm-max-hang", name: "Beastmaker max hang", gear: "Beastmaker 1000", seconds: 180 },
            { id: "push-up", name: "Push-up", gear: "Bodyweight", seconds: 180 },
          ],
        },
        { exercises: [{ id: "forearm-release", name: "Forearm release", gear: "Bodyweight", seconds: 60 }] },
      ],
    };

    const res = validateAndRepairTailoring({
      session: fakeSession,
      stationOverrides: {
        "1:2": { sets: 99, targetRpe: 12, targetLoadKg: 500 },
      },
      state,
      sessionGear: [], // Bodyweight only!
      checkIn: { sleep: 3, energy: 3, motivation: 3, soreness: { wrists: 2, fingers: 2 } },
      now,
    });

    const mainEx = res.session.blocks[1].exercises;
    assert.ok(getExerciseById(mainEx[0].id), "unknown ID must be replaced with valid catalog exercise");
    assert.equal(isFingerHangExercise(mainEx[1].id), false, "tendon guardrail must strip Beastmaker hangs");
    assert.equal(mainEx[2].targetSets, 8, "sets must clamp to <= 8");
    assert.equal(mainEx[2].targetRpe, 9.5, "RPE must clamp to <= 9.5");
    assert.ok(res.guardrailsApplied.length >= 1);
    assert.ok(res.repairs.length >= 1);
  });

  it("executes all 8 coach tools deterministically", () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali" }),
      sessions: [{ date: Date.now() - 86400_000, plan: "cali", seconds: 1500, sessionRpe: 7, exercises: [] }],
    };
    const ctx = {
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: "bodyweight",
      equipmentIds: [],
      stationOverrides: {},
      activeStationIndex: 1,
      session: null,
      now: Date.now(),
      changes: [],
      guardrailsApplied: [],
    };

    const contextRes = executeCoachTool("get_athlete_context", {}, ctx);
    assert.ok(contextRes.stations.length >= 3);

    const searchRes = executeCoachTool("search_exercises", { query: "push", bodyweightOnly: true }, ctx);
    assert.ok(searchRes.count >= 1);

    const buildRes = executeCoachTool("build_tailored_session", { planId: "cali", minutes: 20, effortId: "easy" }, ctx);
    assert.equal(buildRes.minutes, 20);
    assert.equal(buildRes.effortId, "easy");

    const aliasBuild = executeCoachTool(
      "build_tailored_session",
      { planId: "cali", minutes: 25, effortId: "light", equipmentIds: ["kb"] },
      ctx,
    );
    assert.equal(aliasBuild.effortId, "easy");
    assert.ok(ctx.equipmentIds.includes("kettlebells"));

    const swapRes = executeCoachTool("swap_station_exercise", { stationIndex: 1, toExerciseId: "dead-bug", reason: "Gentle core" }, ctx);
    assert.equal(swapRes.ok, true);
    assert.equal(swapRes.newId, "dead-bug");

    const doseRes = executeCoachTool("adjust_station_dose", { stationIndex: 1, sets: 2, targetRpe: 6.5 }, ctx);
    assert.equal(doseRes.ok, true);
    assert.equal(doseRes.targetSets, 2);

    const readyRes = executeCoachTool("assess_readiness", { sleep: 2, soreness: { shoulders: 2 } }, ctx);
    assert.ok(readyRes.score < 80);

    const profRes = executeCoachTool("update_athlete_profile", { weeklyFrequency: 4, goal: "general_strength" }, ctx);
    assert.equal(profRes.ok, true);
    assert.equal(profRes.profile.weeklyFrequency, 4);

    const progRes = executeCoachTool("get_progress_insights", { timeframe: "30d" }, ctx);
    assert.equal(progRes.sessionsInRange, 1);
  });

  it("runs mocked multi-step DeepSeek tool loop and falls back cleanly on network errors", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali" }),
      sessions: [],
    };
    const runtimeCtx = {
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: "bodyweight",
      equipmentIds: [],
      stationOverrides: {},
    };

    let callCount = 0;
    const mockFetch = async () => {
      callCount += 1;
      if (callCount === 1) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              model: "deepseek-v4-pro",
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: "",
                    tool_calls: [
                      {
                        id: "tc_1",
                        type: "function",
                        function: {
                          name: "build_tailored_session",
                          arguments: JSON.stringify({ planId: "cali", minutes: 20, gearMode: "bodyweight" }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            model: "deepseek-v4-pro",
            choices: [
              {
                message: {
                  role: "assistant",
                  content: "I built a 20-minute bodyweight strength session for you.",
                },
              },
            ],
          }),
      };
    };

    const res = await runCoachTurn({
      userMessage: "Give me a 20 min bodyweight workout",
      surface: "home",
      settings: { apiKey: "sk-mock", model: "deepseek-v4-pro" },
      runtimeCtx,
      fetchImpl: mockFetch,
    });
    assert.equal(res.mode, "deepseek");
    assert.equal(res.model, "deepseek-v4-pro");
    assert.equal(res.sessionConfig.minutes, 20);
    assert.equal(res.trace.toolCalls.length, 1);
    assert.match(res.reply, /20-minute bodyweight/);

    // Network failure fallback
    const failingFetch = async () => {
      throw new TypeError("Network offline");
    };
    const fallbackRes = await runCoachTurn({
      userMessage: "25 min bodyweight with sore shoulder",
      surface: "home",
      settings: { apiKey: "sk-mock", model: "deepseek-flash" },
      runtimeCtx,
      fetchImpl: failingFetch,
    });
    assert.equal(fallbackRes.mode, "local");
    assert.equal(fallbackRes.sessionConfig.minutes, 25);
    assert.equal(fallbackRes.checkIn.soreness.shoulders, 2);

    // Typed auth error in direct client
    await assert.rejects(
      () =>
        callDeepSeekChat({
          settings: { apiKey: "bad-key", model: "deepseek-flash" },
          messages: [{ role: "user", content: "hi" }],
          fetchImpl: async () => ({ ok: false, status: 401, text: async () => "Invalid API key" }),
        }),
      (err) => err.code === "AUTH_ERROR",
    );

    const conn = await testDeepSeekConnection(
      { apiKey: "sk-mock", model: "deepseek-flash" },
      async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ model: "deepseek-flash", choices: [{ message: { content: "OK" } }] }),
      }),
    );
    assert.equal(conn.ok, true);
  });

  it("computes timeframe-filtered dashboard stats and plain-English coach digests", async () => {
    const now = Date.now();
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali", weeklyFrequency: 3 }),
      sessions: [
        { date: now - 2 * 86400_000, plan: "cali", seconds: 1800, sessionRpe: 7, exercises: [{ id: "push-up", sets: [{ reps: 12, rpe: 7 }] }] },
        { date: now - 10 * 86400_000, plan: "run", seconds: 1200, sessionRpe: 6, exercises: [] },
        { date: now - 45 * 86400_000, plan: "climb", seconds: 2400, sessionRpe: 8, exercises: [] },
      ],
    };

    const stats7 = computeDashboardStats(state, { timeframe: "7d", now });
    assert.equal(stats7.kpis.workoutsCount, 1);
    assert.equal(stats7.kpis.minutesTotal, 30);

    const stats30 = computeDashboardStats(state, { timeframe: "30d", now });
    assert.equal(stats30.kpis.workoutsCount, 2);
    assert.equal(stats30.kpis.minutesTotal, 50);

    const statsAll = computeDashboardStats(state, { timeframe: "all", now });
    assert.equal(statsAll.kpis.workoutsCount, 3);
    assert.equal(statsAll.kpis.minutesTotal, 90);
    assert.equal(statsAll.dailyActivity.length, 14);

    const digest = await generateCoachProgressDigest({ state, timeframe: "30d", now });
    assert.ok(digest.headline.length > 0);
    assert.ok(digest.wins.length >= 1);

    const debrief = buildLocalPostSessionDebrief({ session: { seconds: 1800, sessionRpe: 7 }, newPRs: [], nextSessionChanges: [] });
    assert.match(debrief.headline, /30-minute/);
  });

  it("honors Beastmaker 2000 (without 1000 schematics) and includes pinch block when requested", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "climb", gear: ["bm1000"] }),
      sessions: [],
    };
    const runtimeCtx = {
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "climb", minutes: 35, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: "equipment",
      equipmentIds: ["bm1000"],
      stationOverrides: {},
    };

    const res = await runCoachTurn({
      userMessage: "Use Beastmaker 2000 and pinch block for a 35 min climbing session",
      surface: "home",
      settings: {},
      runtimeCtx,
    });

    assert.equal(res.equipmentIds[0], "bm2000");
    assert.equal(res.equipmentIds.includes("bm1000"), false);
    assert.equal(res.equipmentIds.includes("pinch"), true);

    const allEx = res.session.blocks.flatMap((b) => b.exercises);
    const hangEx = allEx.filter((e) => e.id.startsWith("bm-") || e.id === "board-hang");
    assert.ok(hangEx.length >= 1, "expected Beastmaker hang exercise");
    for (const h of hangEx) {
      assert.equal(h.gear, "Beastmaker 2000");
    }
    assert.ok(
      allEx.some((e) => ["pinch-lift", "pinch-hold", "plate-pinch"].includes(e.id)),
      "expected pinch block exercise in tailored session",
    );

    // explicitConfig from Customize Magic button
    const customRes = await runCoachTurn({
      userMessage: "Tailor a 40-minute Fingers session (grade 7c) using Beastmaker 2000, Pinch block.",
      surface: "home",
      settings: {},
      explicitConfig: {
        planId: "fingers",
        minutes: 40,
        variantId: "classic",
        effortId: "standard",
        fingerWorkoutId: "a",
        climbingGrade: "7c",
        gearMode: "equipment",
        equipmentIds: ["bm2000", "pinch"],
      },
      runtimeCtx,
    });
    assert.equal(customRes.sessionConfig.minutes, 40);
    assert.equal(customRes.sessionConfig.climbingGrade, "7c");
    const customEx = customRes.session.blocks.flatMap((b) => b.exercises);
    assert.ok(customEx.some((e) => ["pinch-lift", "pinch-hold", "plate-pinch"].includes(e.id)));
  });

  it("adds a pull-up bar exercise mid-session via add_session_exercise without erasing existing exercises", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali" }),
      sessions: [],
    };
    const runtimeCtx = {
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: "bodyweight",
      equipmentIds: [],
      stationOverrides: {},
      activeStationIndex: 1,
    };

    const res = await runCoachTurn({
      userMessage: "Add a pull-up bar exercise to this session",
      surface: "player",
      settings: {},
      runtimeCtx,
    });

    assert.ok(Array.isArray(res.addedExercises) && res.addedExercises.length === 1);
    assert.equal(res.addedExercises[0].blockIdx, 1);
    assert.match(res.addedExercises[0].exercise.gear, /Pull-up bar/i);
    assert.ok(res.session.blocks[1].exercises.some((e) => e.id === res.addedExercises[0].exercise.id));
    // Existing bodyweight exercises must still be present
    assert.ok(res.session.blocks[1].exercises.some((e) => e.id === "push-up"));
    assert.match(res.reply, /without changing your completed stations/i);
  });
});

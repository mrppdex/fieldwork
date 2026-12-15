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
import {
  validateAndRepairTailoring,
  ensureRequestedEquipmentInSession,
  isFingerHangExercise,
  isExerciseCompatibleWithGear,
  inferRequiredEquip,
} from "./coach/validator.mjs";
import { executeCoachTool, collectNegatedSpans, rebuildWorkingSession } from "./coach/tools.mjs";
import { runCoachTurn, generateCoachProgressDigest, buildLocalPostSessionDebrief } from "./coach/harness.mjs";
import { createDefaultProfile, computeDashboardStats, hasEquipmentFor, EXERCISE_PROFILES } from "./adaptive.mjs";
import { equipment, getExerciseCatalog, getExerciseById } from "./engine.mjs";
import { MOCAP_EXERCISES } from "./mocap-exercises.mjs";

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
      changes: [],
      guardrailsApplied: [],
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
      changes: [],
      guardrailsApplied: [],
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

  it("supports 40x50x60 plyo box prompting, validator adapters, and ignores shadow-boxing", async () => {
    const boxIds = new Set([
      "box-squat",
      "box-step-up",
      "box-bulgarian-split-squat",
      "box-incline-push-up",
      "box-decline-push-up",
      "box-dip",
      "box-jump",
      "box-depth-drop",
      "box-lateral-step-over",
    ]);

    const state = {
      profile: createDefaultProfile({ primaryPlan: "climb", equipment: [] }),
      sessions: [],
    };
    const boxRes = await runCoachTurn({
      userMessage: "Build a 30 min workout using my 40x50x60 plyo box",
      surface: "home",
      settings: {},
      runtimeCtx: {
        state,
        checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
        sessionConfig: { planId: "climb", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
        gearMode: "bodyweight",
        equipmentIds: [],
        stationOverrides: {},
      },
    });
    assert.equal(boxRes.gearMode, "equipment");
    assert.ok(boxRes.equipmentIds.includes("box"));
    assert.ok(boxRes.session.blocks[1].exercises.some((e) => boxIds.has(e.id)));

    // Negative test: "shadow-boxing" must NOT activate box equipment
    const shadowRes = await runCoachTurn({
      userMessage: "Give me a 25 min bodyweight workout with shadow-boxing",
      surface: "home",
      settings: {},
      runtimeCtx: {
        state,
        checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
        sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
        gearMode: "bodyweight",
        equipmentIds: [],
        stationOverrides: {},
      },
    });
    assert.equal(shadowRes.equipmentIds.includes("box"), false);

    // Adapter contracts: validateAndRepairTailoring({ proposedConfig }) & ensureRequestedEquipmentInSession({ mustIncludeGear, activeGearSet })
    const repaired = validateAndRepairTailoring({
      proposedConfig: { planId: "run", minutes: 30, gearMode: "equipment", equipmentIds: ["box"] },
      state: { profile: createDefaultProfile({ primaryPlan: "run", equipment: ["box"] }), sessions: [] },
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
    });
    assert.ok(repaired.session?.blocks?.[1]?.exercises?.length > 0);
    const ensured = ensureRequestedEquipmentInSession({
      session: repaired.session,
      mustIncludeGear: ["box"],
      activeGearSet: new Set(["box"]),
    });
    assert.ok(ensured.session.blocks[1].exercises.some((e) => boxIds.has(e.id)));

    // Add box dip mid-session without confusing "dip" for "bar" or falling back to box-squat
    const addBoxDip = await runCoachTurn({
      userMessage: "Add a box dip to this session",
      surface: "player",
      settings: {},
      runtimeCtx: {
        state,
        checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
        sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
        gearMode: "bodyweight",
        equipmentIds: [],
        stationOverrides: {},
        activeStationIndex: 1,
      },
    });
    assert.equal(addBoxDip.addedExercises?.[0]?.exercise?.id, "box-dip");
    assert.equal(addBoxDip.addedExercises?.[0]?.exercise?.gear, "Plyo box (40×50×60 cm)");

    // Add specific box exercises by query tokens (and generic fallback to PREFERRED_BY_EQ.box)
    for (const [prompt, expectedId] of [
      ["Add a box jump", "box-jump"],
      ["Add a box incline push-up", "box-incline-push-up"],
      ["Add a box decline push-up", "box-decline-push-up"],
      ["Add a box depth drop", "box-depth-drop"],
      ["Add a box lateral step over", "box-lateral-step-over"],
      ["Add a box step-up", "box-step-up"],
      ["Add a box bulgarian split squat", "box-bulgarian-split-squat"],
    ]) {
      const addRes = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: {
          state,
          checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
          sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
          gearMode: "equipment",
          equipmentIds: ["box"],
          stationOverrides: {},
        },
      });
      assert.equal(addRes.addedExercises?.[0]?.exercise?.id, expectedId, `prompt "${prompt}" should add ${expectedId}`);
    }

    const genericBoxAdd = await runCoachTurn({
      userMessage: "Add a box exercise",
      surface: "home",
      settings: {},
      runtimeCtx: {
        state,
        checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
        sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
        gearMode: "bodyweight",
        equipmentIds: [],
        stationOverrides: {},
      },
    });
    assert.equal(genericBoxAdd.addedExercises?.[0]?.exercise?.id, "box-squat");

    // Negated box mentions must NOT enable 'box' and must remove previously active 'box'
    for (const [prompt, initEq] of [
      ["I have no box, only pull-up bar", []],
      ["I have no box, only pull-up bar", ["box"]],
      ["No plyo box today, just dumbbells", ["box"]],
      ["Without a box, use resistance band", ["box"]],
      ["Don't have a plyo box, only dumbbells", ["box"]],
      ["exclude box", ["box"]],
      ["skip box", ["box"]],
      ["kickboxing cardio", []],
    ]) {
      const negRes = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: {
          state,
          checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
          sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
          gearMode: initEq.length ? "equipment" : "bodyweight",
          equipmentIds: [...initEq],
          stationOverrides: {},
        },
      });
      assert.equal(negRes.equipmentIds.includes("box"), false, `"${prompt}" (init=${JSON.stringify(initEq)}) must not keep box`);
      const allEx = negRes.session.blocks.flatMap((b) => b.exercises);
      assert.equal(allEx.some((e) => boxIds.has(e.id)), false, `"${prompt}" must emit zero box exercises`);
    }

    // Incline/decline box push-up must enable 'box' WITHOUT triggering 'bench' false positive
    for (const prompt of [
      "Build a 30 min session with incline box push-up",
      "Build a 30 min session with decline box push-up",
    ]) {
      const pushRes = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: {
          state,
          checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
          sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
          gearMode: "bodyweight",
          equipmentIds: [],
          stationOverrides: {},
        },
      });
      assert.equal(pushRes.equipmentIds.includes("bench"), false, `"${prompt}" must not trigger bench`);
      assert.equal(pushRes.equipmentIds.includes("box"), true, `"${prompt}" must enable box`);
    }

    // Genuine bench prompts still enable 'bench'
    for (const prompt of ["Build a 30 min session with incline db press", "Build a 30 min session with decline press"]) {
      const benchRes = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: {
          state,
          checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
          sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
          gearMode: "bodyweight",
          equipmentIds: [],
          stationOverrides: {},
        },
      });
      assert.equal(benchRes.equipmentIds.includes("bench"), true, `"${prompt}" must enable bench`);
    }
  });

  it("handles neither/nor, compound box+bench negation, negated bench->bodyweight, and general negated gear", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali", equipment: [] }),
      sessions: [],
    };
    const isBoxOrBenchEx = (ex) => {
      const g = String(ex?.gear || "").toLowerCase();
      return g.includes("plyo box") || g.includes("training bench") || String(ex?.id || "").startsWith("box-");
    };

    for (const [prompt, initEq, expMode, expEq] of [
      ["No bench or box today, just bodyweight", ["box"], "bodyweight", []],
      ["No bench or box today, just bodyweight", [], "bodyweight", []],
      ["No bench or box today, just bodyweight", ["box", "bench"], "bodyweight", []],
      ["I have neither a box nor a bench", ["box", "bench"], "bodyweight", []],
      ["I have neither a box nor a bench", [], "bodyweight", []],
      ["neither box nor bench", ["box", "bench"], "bodyweight", []],
      ["neither a plyo box nor dumbbells", ["box", "dumbbells"], "bodyweight", []],
      ["Exclude box and bench", ["box", "bench"], "bodyweight", []],
      ["Exclude box and bench", ["box", "bench", "dumbbells"], "equipment", ["dumbbells"]],
      ["I don't have a bench or box, just dumbbells", ["box", "bench"], "equipment", ["dumbbells"]],
      ["I don't have a bench or box, just dumbbells", [], "equipment", ["dumbbells"]],
      ["no box, use bench", [], "equipment", ["bench"]],
      ["no box, use bench", ["box"], "equipment", ["bench"]],
      ["no bench, use plyo box", ["bench"], "equipment", ["box"]],
      ["no bench, use plyo box", [], "equipment", ["box"]],
      ["No dumbbells today, just bodyweight", ["dumbbells"], "bodyweight", []],
      ["Exclude pull-up bar and resistance band", ["bar", "band", "kettlebells"], "equipment", ["kettlebells"]],
      ["Without weight plates, pulley, pinch block, or weighted vest", ["plates", "pulley", "pinch", "vest"], "bodyweight", []],
      ["No beastmaker 1000, use beastmaker 2000", ["bm1000"], "equipment", ["bm2000"]],
    ]) {
      const res = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: {
          state,
          checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
          sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
          gearMode: initEq.length ? "equipment" : "bodyweight",
          equipmentIds: [...initEq],
          stationOverrides: {},
        },
      });
      assert.equal(res.gearMode, expMode, `"${prompt}" (init=${JSON.stringify(initEq)}) gearMode`);
      assert.deepEqual(res.equipmentIds, expEq, `"${prompt}" (init=${JSON.stringify(initEq)}) equipmentIds`);
      const allEx = res.session.blocks.flatMap((b) => b.exercises);
      if (!expEq.includes("box") && !expEq.includes("bench")) {
        assert.equal(allEx.some(isBoxOrBenchEx), false, `"${prompt}" must emit zero box/bench exercises`);
      }
      if (expEq.includes("bench")) {
        assert.equal(allEx.some((e) => String(e.gear || "").toLowerCase().includes("plyo box")), false, `"${prompt}" must not emit box exercises`);
      }
      if (expEq.includes("box")) {
        assert.equal(allEx.some((e) => String(e.gear || "").toLowerCase().includes("training bench")), false, `"${prompt}" must not emit bench exercises`);
      }
    }
  });

  it("handles negated include/add phrases, mixed negate+add, negated plan keywords, and linear compound span scanning", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali", equipment: [] }),
      sessions: [],
    };
    const isBoxEx = (ex) => {
      const g = String(ex?.gear || "").toLowerCase();
      return g.includes("plyo box") || String(ex?.id || "").startsWith("box-");
    };
    const isBenchEx = (ex) => String(ex?.gear || "").toLowerCase().includes("training bench");

    // COACH-NEG-INCLUDE: negated "include" / "add" must NOT enter add_session_exercise
    const negIncludeBoth = await runCoachTurn({
      userMessage: "Do not include box or bench",
      surface: "home",
      settings: {},
      runtimeCtx: {
        state,
        checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
        sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
        gearMode: "equipment",
        equipmentIds: ["box", "bench"],
        stationOverrides: {},
      },
    });
    assert.equal(negIncludeBoth.gearMode, "bodyweight");
    assert.deepEqual(negIncludeBoth.equipmentIds, []);
    assert.equal((negIncludeBoth.addedExercises || []).length, 0);
    const negIncludeBothEx = negIncludeBoth.session.blocks.flatMap((b) => b.exercises);
    assert.equal(negIncludeBothEx.some((e) => isBoxEx(e) || isBenchEx(e)), false);

    for (const prompt of ["Don't include a plyo box", "Do not add box exercises"]) {
      const res = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: {
          state,
          checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
          sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
          gearMode: "equipment",
          equipmentIds: ["box", "bench"],
          stationOverrides: {},
        },
      });
      assert.equal(res.equipmentIds.includes("box"), false, `"${prompt}" must remove box`);
      assert.equal((res.addedExercises || []).length, 0, `"${prompt}" must not add an exercise`);
      const allEx = res.session.blocks.flatMap((b) => b.exercises);
      assert.equal(allEx.some(isBoxEx), false, `"${prompt}" must emit zero box exercises`);
    }

    // Mixed negation + add: remove negated gear AND add requested exercise
    const mixedAdd = await runCoachTurn({
      userMessage: "No box, add a pull-up bar exercise",
      surface: "home",
      settings: {},
      runtimeCtx: {
        state,
        checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
        sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
        gearMode: "equipment",
        equipmentIds: ["box"],
        stationOverrides: {},
      },
    });
    assert.equal(mixedAdd.equipmentIds.includes("box"), false);
    assert.equal(mixedAdd.equipmentIds.includes("bar"), true);
    assert.equal((mixedAdd.addedExercises || []).length, 1);
    assert.match(mixedAdd.addedExercises[0].exercise.gear, /Pull-up bar/i);
    const mixedAllEx = mixedAdd.session.blocks.flatMap((b) => b.exercises);
    assert.equal(mixedAllEx.some(isBoxEx), false);

    // COACH-NEG-PLAN-MATCH: negated Beastmaker must NOT switch planId from 'cali' to 'climb'
    const negPlanRes = await runCoachTurn({
      userMessage: "No Beastmaker today, just plyo box",
      surface: "home",
      settings: {},
      runtimeCtx: {
        state,
        checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
        sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
        gearMode: "equipment",
        equipmentIds: ["bm2000"],
        stationOverrides: {},
      },
    });
    assert.equal(negPlanRes.sessionConfig.planId, "cali");
    assert.deepEqual(negPlanRes.equipmentIds, ["box"]);

    // Linear O(K) compound overlap check preserves deduplication and scales cleanly
    const dedupCtx = collectNegatedSpans("no box-free today, only dumbbells, and bench-free");
    assert.deepEqual(
      dedupCtx.spans.map((s) => s.text),
      ["no box-free", "bench-free"],
    );
    const manyCompounds = Array.from({ length: 2000 }, (_, i) => (i % 2 === 0 ? `no-item${i}` : `item${i}-free`)).join(" ");
    const t0 = performance.now();
    const stressCtx = collectNegatedSpans(manyCompounds);
    const elapsedMs = performance.now() - t0;
    assert.equal(stressCtx.spans.length, 2000);
    assert.ok(elapsedMs < 50, `expected linear-time compound scan, took ${elapsedMs.toFixed(2)} ms`);
  });

  it("handles conjoined negated verbs, gerund exclusions, bench dip precedence, and negated fingerboard soreness", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali", equipment: [] }),
      sessions: [],
    };
    const isBoxEx = (ex) => {
      const g = String(ex?.gear || "").toLowerCase();
      return g.includes("plyo box") || String(ex?.id || "").startsWith("box-");
    };
    const isBenchEx = (ex) => String(ex?.gear || "").toLowerCase().includes("training bench");
    const makeCtx = (equipmentIds, planId = "cali") => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId, minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: equipmentIds.length ? "equipment" : "bodyweight",
      equipmentIds: [...equipmentIds],
      stationOverrides: {},
    });

    // COACH-NEG-INCLUDE-CONJOINED + COACH-NEG-GERUND single-box removal
    for (const prompt of [
      "Don't add or include box",
      "Do not include or add box",
      "Skip adding box exercises",
      "Without adding a plyo box",
    ]) {
      const res = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: makeCtx(["box", "bench"]),
      });
      assert.equal(res.equipmentIds.includes("box"), false, `"${prompt}" must remove box`);
      assert.deepEqual(res.equipmentIds, ["bench"], `"${prompt}" must keep bench`);
      assert.equal((res.addedExercises || []).length, 0, `"${prompt}" must add zero exercises`);
      const allEx = res.session.blocks.flatMap((b) => b.exercises);
      assert.equal(allEx.some(isBoxEx), false, `"${prompt}" must emit zero box exercises`);
    }

    // COACH-NEG-GERUND multi-gear exclusion
    const avoidBoth = await runCoachTurn({
      userMessage: "Avoid including box or bench",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(["box", "bench"]),
    });
    assert.equal(avoidBoth.gearMode, "bodyweight");
    assert.deepEqual(avoidBoth.equipmentIds, []);
    assert.equal((avoidBoth.addedExercises || []).length, 0);
    const avoidBothEx = avoidBoth.session.blocks.flatMap((b) => b.exercises);
    assert.equal(avoidBothEx.some((e) => isBoxEx(e) || isBenchEx(e)), false);

    // Bench dip precedence over bar/dip while removing negated box
    const benchDipRes = await runCoachTurn({
      userMessage: "No box, add a bench dip",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(["box", "bench"]),
    });
    assert.equal(benchDipRes.equipmentIds.includes("box"), false);
    assert.equal(benchDipRes.equipmentIds.includes("bench"), true);
    assert.equal(benchDipRes.addedExercises?.[0]?.exercise?.id, "bench-dip");
    assert.equal(benchDipRes.session.blocks.flatMap((b) => b.exercises).some(isBoxEx), false);

    // Negated fingerboard must not switch plan or trigger false finger soreness
    const negFingerboardRes = await runCoachTurn({
      userMessage: "No fingerboard or beastmaker today, just plyo box",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(["bm2000"], "cali"),
    });
    assert.equal(negFingerboardRes.sessionConfig.planId, "cali");
    assert.deepEqual(negFingerboardRes.equipmentIds, ["box"]);
    assert.equal(negFingerboardRes.checkIn?.soreness?.fingers, undefined);

    // Positive finger pain with negated box still triggers finger soreness
    const posFingerHurtRes = await runCoachTurn({
      userMessage: "My finger hurts, no box today",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(["box"], "cali"),
    });
    assert.equal(posFingerHurtRes.equipmentIds.includes("box"), false);
    assert.equal(posFingerHurtRes.checkIn?.soreness?.fingers, 2);

    // Regression checks: "no gear", "no equipment", "no pain with box squat"
    for (const bwPrompt of ["no gear", "no equipment"]) {
      const res = await runCoachTurn({
        userMessage: bwPrompt,
        surface: "home",
        settings: {},
        runtimeCtx: makeCtx(["box", "bench"]),
      });
      assert.equal(res.gearMode, "bodyweight", `"${bwPrompt}" gearMode`);
      assert.deepEqual(res.equipmentIds, [], `"${bwPrompt}" equipmentIds`);
    }
    const noPainBox = await runCoachTurn({
      userMessage: "No pain with box squat",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx([]),
    });
    assert.equal(noPainBox.equipmentIds.includes("box"), true);
  });

  it("populates full targetSets/targetReps/targetHoldSec/targetRpe/pattern on add_session_exercise and matches plates, vest, and pulley", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali", equipment: ["box", "plates", "vest", "pulley"] }),
      sessions: [],
    };
    const makeCtx = (eq = []) => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "cali", minutes: 35, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: eq.length ? "equipment" : "bodyweight",
      equipmentIds: eq,
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
      activeStationIndex: 1,
    });

    // Finding #3: timed exercise via add_session_exercise
    const timedCtx = makeCtx(["box"]);
    const timedRes = executeCoachTool(
      "add_session_exercise",
      { exerciseId: "box-lateral-step-over", block: "main", reason: "Plyo conditioning" },
      timedCtx,
    );
    assert.equal(timedRes.ok, true);
    const addedTimed = timedCtx.addedExercises?.[0]?.exercise;
    assert.ok(addedTimed);
    assert.ok(Number.isInteger(addedTimed.targetSets) && addedTimed.targetSets >= 2, `expected targetSets >= 2, got ${addedTimed.targetSets}`);
    assert.equal(addedTimed.targetReps, null);
    assert.ok(Number.isFinite(addedTimed.targetHoldSec) && addedTimed.targetHoldSec >= 20);
    assert.ok(Number.isFinite(addedTimed.targetRpe) && addedTimed.targetRpe >= 5);
    assert.equal(addedTimed.pattern, "conditioning");

    // Finding #3: rep-based exercise via add_session_exercise
    const repCtx = makeCtx(["box"]);
    const repRes = executeCoachTool(
      "add_session_exercise",
      { exerciseId: "box-step-up", block: "main", reason: "Unilateral box strength" },
      repCtx,
    );
    assert.equal(repRes.ok, true);
    const addedRep = repCtx.addedExercises?.[0]?.exercise;
    assert.ok(addedRep);
    assert.ok(Number.isInteger(addedRep.targetSets) && addedRep.targetSets >= 2, `expected targetSets >= 2, got ${addedRep.targetSets}`);
    assert.ok(Number.isFinite(addedRep.targetReps) && addedRep.targetReps >= 5);
    assert.equal(addedRep.targetHoldSec, null);
    assert.ok(Number.isFinite(addedRep.targetRpe) && addedRep.targetRpe >= 5);
    assert.equal(addedRep.pattern, "squat");

    // Finding #6: plates, weighted vest, and pulley local intent + add_session_exercise
    const plateTurn = await runCoachTurn({
      userMessage: "Add a weight plate exercise to this session",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx([]),
    });
    assert.equal(plateTurn.equipmentIds.includes("plates"), true);
    assert.match(plateTurn.addedExercises?.[0]?.exercise?.gear || "", /Weight plates/i);

    const vestTurn = await runCoachTurn({
      userMessage: "Add a weighted vest exercise to today",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx([]),
    });
    assert.equal(vestTurn.equipmentIds.includes("vest"), true);
    const vestEx = vestTurn.addedExercises?.[0]?.exercise;
    assert.ok(vestEx);
    assert.equal(vestEx.vestLoaded, true);
    assert.match(vestEx.gear || "", /Weighted vest/i);

    const pulleyTurn = await runCoachTurn({
      userMessage: "Add a pulley exercise to today",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx([]),
    });
    assert.equal(pulleyTurn.equipmentIds.includes("pulley"), true);
    assert.match(pulleyTurn.addedExercises?.[0]?.exercise?.gear || "", /Pulley/i);
  });

  it("strips vestLoaded when vest is disabled, rejects Pulley + bar with bar alone, and handles weighted vest pull-up/dip & hands", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali", equipment: [] }),
      sessions: [],
    };
    const makeCtx = (eq = [], planId = "cali") => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId, minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: eq.length ? "equipment" : "bodyweight",
      equipmentIds: [...eq],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
    });

    // 1. validateAndRepairTailoring strips vestLoaded/loadEquipment when sessionGear excludes 'vest'
    const vestAddCtx = makeCtx(["vest"]);
    const vestAddRes = executeCoachTool(
      "add_session_exercise",
      { exerciseId: "tempo-push-up", equipmentId: "vest", block: "main", reason: "Vest push" },
      vestAddCtx,
    );
    assert.equal(vestAddRes.ok, true);
    const vestStation = vestAddCtx.addedExercises?.[0]?.exercise;
    assert.equal(vestStation.vestLoaded, true);
    assert.equal(vestStation.gear, "Weighted vest");

    const stripped = validateAndRepairTailoring({
      session: { blocks: [{ exercises: [] }, { exercises: [vestStation] }, { exercises: [] }] },
      state,
      sessionGear: [],
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
    });
    const repairedVest = stripped.session.blocks[1].exercises[0];
    assert.equal(repairedVest.id, "tempo-push-up");
    assert.equal(repairedVest.vestLoaded, undefined);
    assert.equal(repairedVest.loadEquipment, undefined);
    assert.equal(repairedVest.recommendedLoadKg, undefined);
    assert.equal(repairedVest.gear, "Bodyweight");
    assert.doesNotMatch(repairedVest.dose, /^Weighted vest/i);
    assert.ok(stripped.repairs.some((r) => /vest/i.test(r)), `expected vest repair note, got ${JSON.stringify(stripped.repairs)}`);

    // 2. Pulley + bar must NOT pass with 'bar' alone, and must match adaptive.mjs hasEquipmentFor across all exercises × single-gear subsets
    const latPulldown = getExerciseById("pulley-lat-pulldown");
    const cableRow = getExerciseById("pulley-cable-row");
    assert.equal(isExerciseCompatibleWithGear(latPulldown, new Set(["bar"])), false);
    assert.equal(isExerciseCompatibleWithGear(cableRow, new Set(["bar"])), false);
    assert.equal(isExerciseCompatibleWithGear(latPulldown, new Set(["pulley"])), true);
    assert.equal(isExerciseCompatibleWithGear(vestStation, new Set([])), false);
    assert.equal(isExerciseCompatibleWithGear(vestStation, new Set(["vest"])), true);

    const catalog = getExerciseCatalog();
    const gearSubsets = [[], ...equipment.map((e) => [e.id])];
    for (const gearList of gearSubsets) {
      const gearSet = new Set(gearList);
      for (const ex of catalog) {
        assert.equal(
          isExerciseCompatibleWithGear(ex, gearSet),
          hasEquipmentFor(ex.id, gearList),
          `gear parity mismatch for ${ex.id} with ${JSON.stringify(gearList)}`,
        );
      }
    }

    const pulleyRepaired = validateAndRepairTailoring({
      session: { blocks: [{ exercises: [] }, { exercises: [latPulldown, cableRow] }, { exercises: [] }] },
      state,
      sessionGear: ["bar"],
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
    });
    assert.equal(
      pulleyRepaired.session.blocks[1].exercises.some((e) => e.id === "pulley-lat-pulldown" || e.id === "pulley-cable-row"),
      false,
    );
    assert.equal(pulleyRepaired.repairs.length, 2);

    // 3. Weighted vest pull-up & dip precedence over bar + safe bar exclusion
    const vestPull = await runCoachTurn({
      userMessage: "Add a weighted vest pull-up",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx([]),
    });
    const vestPullEx = vestPull.addedExercises?.[0]?.exercise;
    assert.equal(vestPullEx?.id, "strict-pull-up");
    assert.equal(vestPullEx?.vestLoaded, true);
    assert.equal(vestPullEx?.loadEquipment, "vest");
    assert.match(vestPullEx?.gear || "", /Weighted vest/i);
    assert.equal(vestPull.equipmentIds.includes("vest"), true);
    assert.equal(vestPull.equipmentIds.includes("bar"), true);

    const vestDip = await runCoachTurn({
      userMessage: "Add a weighted vest dip",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx([]),
    });
    const vestDipEx = vestDip.addedExercises?.[0]?.exercise;
    assert.equal(vestDipEx?.id, "bar-dip");
    assert.equal(vestDipEx?.vestLoaded, true);
    assert.equal(vestDipEx?.loadEquipment, "vest");
    assert.match(vestDipEx?.gear || "", /Weighted vest/i);
    assert.equal(vestDip.equipmentIds.includes("vest"), true);
    assert.equal(vestDip.equipmentIds.includes("bar"), true);

    const noBarVestPull = await runCoachTurn({
      userMessage: "No pull-up bar, add a weighted vest pull-up",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(["bar"]),
    });
    assert.equal(noBarVestPull.equipmentIds.includes("bar"), false);
    assert.equal(noBarVestPull.equipmentIds.includes("vest"), true);
    assert.notEqual(noBarVestPull.addedExercises?.[0]?.exercise?.id, "strict-pull-up");
    assert.equal(noBarVestPull.addedExercises?.[0]?.exercise?.vestLoaded, true);

    // 4. ensureRequestedEquipmentInSession('vest') on planId: 'hands'
    const handsVest = await runCoachTurn({
      userMessage: "Build a 30 min workout using my weighted vest",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx([], "hands"),
    });
    assert.equal(handsVest.equipmentIds.includes("vest"), true);
    assert.equal(
      handsVest.session.blocks[1].exercises.some((e) => e.vestLoaded === true && e.loadEquipment === "vest"),
      true,
      "hands plan with weighted vest request must include a vest-loaded exercise in main block",
    );
  });

  it("enforces active gear compatibility and excluded equipment/loadEquipment in add_session_exercise", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali", equipment: [] }),
      sessions: [],
    };
    const makeCtx = (eq = []) => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "cali", minutes: 30, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: eq.length ? "equipment" : "bodyweight",
      equipmentIds: [...eq],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
    });

    // 1. Movement-named prompts on bodyweight must NEVER emit unowned gear (Beastmaker 1000 / Kettlebells / etc.)
    for (const prompt of ["Add a dead hang", "Add a goblet squat", "Add a bicep curl"]) {
      const res = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: makeCtx([]),
      });
      assert.equal(res.gearMode, "bodyweight", `"${prompt}" must keep gearMode=bodyweight`);
      assert.deepEqual(res.equipmentIds, [], `"${prompt}" must keep equipmentIds=[]`);
      for (const added of res.addedExercises || []) {
        assert.equal(
          isExerciseCompatibleWithGear(added.exercise, new Set()),
          true,
          `"${prompt}" added incompatible exercise ${added.exercise.id} (${added.exercise.gear})`,
        );
        assert.doesNotMatch(added.exercise.gear || "", /Beastmaker|Kettlebell/i);
      }
      for (const ex of res.session.blocks.flatMap((b) => b.exercises)) {
        assert.equal(isExerciseCompatibleWithGear(ex, new Set()), true);
      }
    }

    // 2. Explicit negations + movement prompts must NEVER emit excluded equipment or loadEquipment
    for (const [prompt, excludedIds] of [
      ["No kettlebells, add a goblet squat", ["kettlebells"]],
      ["No Beastmaker, add a dead hang", ["bm1000", "bm2000"]],
      ["No dumbbells, add a chest-supported row", ["dumbbells"]],
    ]) {
      const res = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: makeCtx(["box", "kettlebells", "dumbbells"]),
      });
      for (const exId of excludedIds) {
        assert.equal(res.equipmentIds.includes(exId), false, `"${prompt}" must exclude ${exId}`);
      }
      const activeSet = new Set(res.gearMode === "bodyweight" ? [] : res.equipmentIds);
      const excludedSet = new Set(excludedIds);
      const allEx = [
        ...(res.addedExercises || []).map((a) => a.exercise),
        ...res.session.blocks.flatMap((b) => b.exercises),
      ];
      for (const ex of allEx) {
        assert.equal(isExerciseCompatibleWithGear(ex, activeSet), true, `"${prompt}" emitted incompatible ${ex.id}`);
        const req = inferRequiredEquip(ex);
        const loadEq = ex.loadEquipment || EXERCISE_PROFILES[ex.id]?.loadEquipment || null;
        assert.equal(req.some((r) => excludedSet.has(r)), false, `"${prompt}" emitted excluded gear on ${ex.id}`);
        assert.equal(Boolean(loadEq && excludedSet.has(loadEq)), false, `"${prompt}" emitted excluded loadEquipment ${loadEq} on ${ex.id}`);
        if (excludedSet.has("bm1000") || excludedSet.has("bm2000")) {
          assert.equal(isFingerHangExercise(ex.id), false, `"${prompt}" emitted hangboard drill ${ex.id}`);
        }
      }
    }

    // 3. Direct incompatible exerciseId call must fail cleanly rather than emitting unowned gear
    const directBwCtx = makeCtx([]);
    const directRes = executeCoachTool("add_session_exercise", { exerciseId: "kb-goblet-squat", block: "main" }, directBwCtx);
    assert.equal(directRes.ok, false);
    assert.equal((directBwCtx.addedExercises || []).length, 0);
  });

  it("supports all 12 equipment IDs (including bm2000) and blocks dumbbell-loaded bench drills without dumbbells", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "climb", equipment: [] }),
      sessions: [],
    };
    const makeCtx = (eq = [], planId = "climb") => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId, minutes: 35, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: eq.length ? "equipment" : "bodyweight",
      equipmentIds: [...eq],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
    });

    // 1. All 12 equipment IDs succeed via executeCoachTool('add_session_exercise', { equipmentId, block: 'main' })
    const allEquipmentIds = [
      "bm1000", "bm2000", "pinch", "bar", "band", "bench",
      "plates", "dumbbells", "kettlebells", "vest", "pulley", "box",
    ];
    assert.deepEqual([...allEquipmentIds].sort(), equipment.map((e) => e.id).sort());
    for (const eqId of allEquipmentIds) {
      const ctx = makeCtx([]);
      const res = executeCoachTool("add_session_exercise", { equipmentId: eqId, block: "main" }, ctx);
      assert.equal(res.ok, true, `executeCoachTool add_session_exercise failed for ${eqId}: ${res.error}`);
      const addedEx = ctx.addedExercises?.[0]?.exercise;
      assert.ok(addedEx, `missing added exercise for ${eqId}`);
      if (eqId === "bm2000") {
        assert.equal(isFingerHangExercise(addedEx.id), true);
        assert.equal(addedEx.gear, "Beastmaker 2000");
      }
      if (eqId === "bench") {
        assert.equal(addedEx.id.startsWith("db-"), false, `bench-only must not emit ${addedEx.id}`);
        assert.equal(EXERCISE_PROFILES[addedEx.id]?.loadEquipment, undefined);
      }
    }

    // 2. All 12 equipment IDs succeed via runCoachTurn('Add a <equipment> exercise')
    const turnPrompts = [
      ["bm1000", "Add a Beastmaker 1000 hang"],
      ["bm2000", "Add a Beastmaker 2000 max hang"],
      ["bm2000", "Add a bm2000 sloper hang"],
      ["pinch", "Add a pinch block lift"],
      ["bar", "Add a pull-up bar exercise"],
      ["band", "Add a resistance band row"],
      ["bench", "Add a training bench exercise"],
      ["plates", "Add a weight plate squat"],
      ["dumbbells", "Add a dumbbell floor press"],
      ["kettlebells", "Add a kettlebell swing"],
      ["vest", "Add a weighted vest push-up"],
      ["pulley", "Add a pulley lat pulldown"],
      ["box", "Add a plyo box squat"],
    ];
    for (const [eqId, prompt] of turnPrompts) {
      const res = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: makeCtx([]),
      });
      assert.equal(res.equipmentIds.includes(eqId), true, `"${prompt}" must activate ${eqId}`);
      assert.equal((res.addedExercises || []).length, 1, `"${prompt}" must add 1 exercise, reply="${res.reply}"`);
      const addedEx = res.addedExercises[0].exercise;
      if (eqId === "bm2000") {
        assert.equal(isFingerHangExercise(addedEx.id), true);
        assert.equal(addedEx.gear, "Beastmaker 2000");
      }
      if (eqId === "bench") {
        assert.equal(addedEx.id.startsWith("db-"), false, `"${prompt}" leaked dumbbell drill ${addedEx.id}`);
      }
    }

    // 3. Cross-board negation: "No bm1000, add a Beastmaker 2000 hang"
    const crossBoard = await runCoachTurn({
      userMessage: "No bm1000, add a Beastmaker 2000 hang",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(["bm1000"]),
    });
    assert.equal(crossBoard.equipmentIds.includes("bm1000"), false);
    assert.equal(crossBoard.equipmentIds.includes("bm2000"), true);
    assert.equal(crossBoard.addedExercises.length, 1);
    assert.equal(isFingerHangExercise(crossBoard.addedExercises[0].exercise.id), true);
    assert.equal(crossBoard.addedExercises[0].exercise.gear, "Beastmaker 2000");

    // 4. Bench-only must reject db-* drills unless dumbbells are active
    const directDbBench = executeCoachTool(
      "add_session_exercise",
      { exerciseId: "db-bench-press", equipmentId: "bench", block: "main" },
      makeCtx([]),
    );
    assert.equal(directDbBench.ok, false);

    const chestRowNoDb = await runCoachTurn({
      userMessage: "Add a chest-supported row",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(["bench"]),
    });
    assert.equal(chestRowNoDb.equipmentIds.includes("dumbbells"), false);
    assert.equal(chestRowNoDb.addedExercises.length, 1);
    assert.equal(chestRowNoDb.addedExercises[0].exercise.id.startsWith("db-"), false);
    assert.equal(EXERCISE_PROFILES[chestRowNoDb.addedExercises[0].exercise.id]?.loadEquipment, undefined);

    const chestRowWithDb = await runCoachTurn({
      userMessage: "Add a chest-supported row",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(["dumbbells"]),
    });
    assert.equal(chestRowWithDb.addedExercises[0]?.exercise?.id, "db-chest-supported-row");

    const dbBenchExplicit = await runCoachTurn({
      userMessage: "Add a dumbbell bench press",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx([]),
    });
    assert.equal(dbBenchExplicit.equipmentIds.includes("bench"), true);
    assert.equal(dbBenchExplicit.equipmentIds.includes("dumbbells"), true);
    assert.equal(dbBenchExplicit.addedExercises[0]?.exercise?.id, "db-bench-press");
  });

  it("populates discrete load metadata on add_session_exercise, snaps adjust_station_dose targetLoadKg, and handles plural kettlebells/dumbbells", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali", equipment: ["kettlebells", "dumbbells", "plates", "pulley", "vest"] }),
      sessions: [],
    };
    const makeCtx = (eq = []) => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "cali", minutes: 35, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: eq.length ? "equipment" : "bodyweight",
      equipmentIds: [...eq],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
    });

    // 1. Gap #3: discrete load metadata on kb-*, db-*, plate-*, pulley-*
    for (const [exerciseId, equipmentId, expectedLoadEq, expectedPair, expectedSinglePlate] of [
      ["kb-swing", "kettlebells", "kettlebells", false, false],
      ["db-split-squat", "dumbbells", "dumbbells", true, false],
      ["plate-goblet-squat", "plates", "plates", false, true],
      ["pulley-lat-pulldown", "pulley", "pulley", false, false],
    ]) {
      const ctx = makeCtx([equipmentId]);
      const res = executeCoachTool("add_session_exercise", { exerciseId, equipmentId, block: "main" }, ctx);
      assert.equal(res.ok, true, `add_session_exercise failed for ${exerciseId}: ${res.error}`);
      const ex = ctx.addedExercises?.[0]?.exercise;
      assert.ok(ex);
      assert.equal(ex.loadEquipment, expectedLoadEq);
      assert.equal(Boolean(ex.loadPair), expectedPair);
      assert.equal(Boolean(ex.loadSinglePlate), expectedSinglePlate);
      assert.ok(Number.isFinite(ex.recommendedLoadKg) && ex.recommendedLoadKg > 0);
      assert.ok(Array.isArray(ex.availableLoadsKg) && ex.availableLoadsKg.length > 0);
      assert.ok(typeof ex.loadDisplay === "string" && ex.loadDisplay.length > 0);
      assert.equal(ex.dose.startsWith(`${ex.loadDisplay}: `), true, `expected dose prefix "${ex.loadDisplay}: " on "${ex.dose}"`);
    }

    // 2. Gap #2: adjust_station_dose targetLoadKg inventory snapping + loadDisplay/recommendedLoadKg/dose sync
    const kbCtx = makeCtx(["kettlebells"]);
    rebuildWorkingSession(kbCtx);
    const kbMainIdx = kbCtx.session.blocks[1].exercises.findIndex((e) => e.id === "kb-goblet-squat");
    assert.ok(kbMainIdx >= 0);
    const kbIdx = kbCtx.session.blocks[0].exercises.length + kbMainIdx;
    const kbAdj12 = executeCoachTool("adjust_station_dose", { stationIndex: kbIdx, targetLoadKg: 12, reason: "Use 12 kg KB" }, kbCtx);
    assert.equal(kbAdj12.ok, true);
    assert.equal(kbAdj12.targetLoadKg, 12);
    const kbSt12 = kbCtx.session.blocks[1].exercises[kbMainIdx];
    assert.equal(kbSt12.recommendedLoadKg, 12);
    assert.equal(kbSt12.loadDisplay, "12 kg KB");
    assert.match(kbSt12.dose, /^12 kg KB: /);

    const kbAdj19 = executeCoachTool("adjust_station_dose", { stationIndex: kbIdx, targetLoadKg: 19, reason: "Step up to 20 kg KB" }, kbCtx);
    assert.equal(kbAdj19.ok, true);
    assert.equal(kbAdj19.targetLoadKg, 20);
    const kbSt20 = kbCtx.session.blocks[1].exercises[kbMainIdx];
    assert.equal(kbSt20.recommendedLoadKg, 20);
    assert.equal(kbSt20.loadDisplay, "20 kg KB");
    assert.match(kbSt20.dose, /^20 kg KB: /);

    const dbCtx = makeCtx(["dumbbells"]);
    rebuildWorkingSession(dbCtx);
    const dbMainIdx = dbCtx.session.blocks[1].exercises.findIndex((e) => e.id === "db-floor-press");
    assert.ok(dbMainIdx >= 0);
    const dbIdx = dbCtx.session.blocks[0].exercises.length + dbMainIdx;
    const dbAdj = executeCoachTool("adjust_station_dose", { stationIndex: dbIdx, targetLoadKg: 18, reason: "Pair of 10 kg DB" }, dbCtx);
    assert.equal(dbAdj.ok, true);
    assert.equal(dbAdj.targetLoadKg, 20);
    const dbSt = dbCtx.session.blocks[1].exercises[dbMainIdx];
    assert.equal(dbSt.recommendedLoadKg, 20);
    assert.equal(dbSt.loadDisplay, "2×10 kg DB");
    assert.match(dbSt.dose, /^2×10 kg DB: /);

    const vestCtx = makeCtx(["vest"]);
    rebuildWorkingSession(vestCtx);
    const vestMainIdx = vestCtx.session.blocks[1].exercises.findIndex((e) => e.id === "push-up");
    assert.ok(vestMainIdx >= 0);
    const vestIdx = vestCtx.session.blocks[0].exercises.length + vestMainIdx;
    const vestAdj = executeCoachTool("adjust_station_dose", { stationIndex: vestIdx, targetLoadKg: 9.6, reason: "10 kg vest" }, vestCtx);
    assert.equal(vestAdj.ok, true);
    assert.equal(vestAdj.targetLoadKg, 10);
    const vestSt = vestCtx.session.blocks[1].exercises[vestMainIdx];
    assert.equal(vestSt.recommendedLoadKg, 10);
    assert.equal(vestSt.loadDisplay, "+10 kg vest");
    assert.match(vestSt.dose, /^Weighted vest \(\+10 kg vest\): /);

    // 3. Gap #4: plural "kettlebells" and "dumbbells" in executeCoachTool("add_session_exercise", { query })
    const pluralKbCtx = makeCtx([]);
    const pluralKbRes = executeCoachTool("add_session_exercise", { query: "add kettlebells exercise", block: "main" }, pluralKbCtx);
    assert.equal(pluralKbRes.ok, true, `plural kettlebells failed: ${pluralKbRes.error}`);
    assert.equal(pluralKbCtx.equipmentIds.includes("kettlebells"), true);
    assert.equal(pluralKbCtx.addedExercises?.[0]?.exercise?.loadEquipment, "kettlebells");

    const pluralDbCtx = makeCtx([]);
    const pluralDbRes = executeCoachTool("add_session_exercise", { query: "add dumbbells exercise", block: "main" }, pluralDbCtx);
    assert.equal(pluralDbRes.ok, true, `plural dumbbells failed: ${pluralDbRes.error}`);
    assert.equal(pluralDbCtx.equipmentIds.includes("dumbbells"), true);
    assert.equal(pluralDbCtx.addedExercises?.[0]?.exercise?.loadEquipment, "dumbbells");
  });

  it("scales down the active station's actual targetSets (never bumping 1-set stations to 2) on 'This feels too hard, scale it down'", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "climb", equipment: ["bm1000", "bar", "box"] }),
      sessions: [],
    };
    const baseCtx = {
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: { planId: "climb", climbFocus: "full", minutes: 35, variantId: "classic", effortId: "standard", fingerWorkoutId: "a", climbingGrade: "7a" },
      gearMode: "equipment",
      equipmentIds: ["bm1000", "bar", "box"],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
    };
    rebuildWorkingSession(baseCtx);
    const session = baseCtx.session;
    assert.ok(session.blocks[1].exercises[0].targetSets >= 3, "baseline main block[0] should have >= 3 sets");

    const flat = session.blocks.flatMap((b, bIdx) => b.exercises.map((ex, eIdx) => ({ ex, bIdx, eIdx })));
    const oneSetIdx = flat.findIndex((item) => item.ex.targetSets === 1);
    assert.ok(oneSetIdx >= 0, "expected at least one 1-set station in session");

    const oneSetRes = await runCoachTurn({
      userMessage: "This feels too hard, scale it down",
      surface: "player",
      settings: {},
      runtimeCtx: {
        state,
        checkIn: baseCtx.checkIn,
        sessionConfig: baseCtx.sessionConfig,
        gearMode: baseCtx.gearMode,
        equipmentIds: baseCtx.equipmentIds,
        stationOverrides: {},
        activeStationIndex: oneSetIdx,
        currentSession: session,
      },
    });
    const oneSetMeta = flat[oneSetIdx];
    const updatedOneSet = oneSetRes.session.blocks[oneSetMeta.bIdx].exercises[oneSetMeta.eIdx];
    assert.equal(updatedOneSet.targetSets, 1, "1-set station must remain 1 set, never increase to 2");
    assert.equal(updatedOneSet.targetRpe, 6.5);
    assert.equal(
      oneSetRes.session.blocks[1].exercises[0].targetSets,
      session.blocks[1].exercises[0].targetSets,
      "unrelated blocks[1].exercises[0] must remain unchanged",
    );

    // A 4-set station reduces to 3 (not blocks[1].exercises[0]'s sets - 1)
    const fourSetSession = structuredClone(session);
    const targetMainIdx = Math.min(1, fourSetSession.blocks[1].exercises.length - 1);
    fourSetSession.blocks[1].exercises[targetMainIdx].targetSets = 4;
    if (fourSetSession.blocks[1].exercises[targetMainIdx].intervals) {
      fourSetSession.blocks[1].exercises[targetMainIdx].intervals.sets = 4;
    }
    const fourFlatIdx = fourSetSession.blocks[0].exercises.length + targetMainIdx;
    const fourSetRes = await runCoachTurn({
      userMessage: "This feels too hard, scale it down",
      surface: "player",
      settings: {},
      runtimeCtx: {
        state,
        checkIn: baseCtx.checkIn,
        sessionConfig: baseCtx.sessionConfig,
        gearMode: baseCtx.gearMode,
        equipmentIds: baseCtx.equipmentIds,
        stationOverrides: {},
        activeStationIndex: fourFlatIdx,
        currentSession: fourSetSession,
      },
    });
    assert.equal(fourSetRes.session.blocks[1].exercises[targetMainIdx].targetSets, 3);
    assert.equal(fourSetRes.session.blocks[1].exercises[targetMainIdx].targetRpe, 6.5);
  });

  it("preserves runtimeCtx.addedExercises across Coach turns and syncs dose set counts & hangboard targetLoadKg", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "cali", equipment: ["box"] }),
      sessions: [],
    };
    const checkIn = { sleep: 4, energy: 4, motivation: 4, soreness: {} };
    const sessionConfig = {
      planId: "cali",
      climbFocus: "full",
      minutes: 35,
      variantId: "classic",
      effortId: "standard",
      fingerWorkoutId: "a",
      climbingGrade: "7a",
    };

    // 1. Add kettlebell swing on Turn 1
    const turn1 = await runCoachTurn({
      userMessage: "Add a kettlebell swing",
      surface: "home",
      settings: {},
      runtimeCtx: {
        state,
        checkIn,
        sessionConfig,
        gearMode: "equipment",
        equipmentIds: ["box"],
        stationOverrides: {},
      },
    });
    assert.equal(turn1.addedExercises.length, 1);
    assert.equal(turn1.allAddedExercises.length, 1);
    assert.equal(turn1.addedExercises[0].exercise.id, "kb-swing");
    const flat1 = turn1.session.blocks.flatMap((b) => b.exercises);
    const kbFlatIdx = flat1.findIndex((e) => e.id === "kb-swing");
    assert.ok(kbFlatIdx >= 0);
    const kbBefore = flat1[kbFlatIdx];
    assert.ok(kbBefore.targetSets >= 2);

    // 2. Turn 2: "Too hard" on Coach-added kb-swing preserves it without duplicating or hitting Child's pose
    const callerAddedSnapshot = turn1.allAddedExercises.map((item) => ({ ...item, exercise: { ...item.exercise } }));
    const turn2 = await runCoachTurn({
      userMessage: "This feels too hard, scale it down",
      surface: "player",
      settings: {},
      runtimeCtx: {
        state,
        checkIn,
        sessionConfig,
        gearMode: "equipment",
        equipmentIds: turn1.equipmentIds,
        stationOverrides: turn1.stationOverrides,
        addedExercises: callerAddedSnapshot,
        activeStationIndex: kbFlatIdx,
        currentSession: turn1.session,
      },
    });
    assert.equal(turn2.addedExercises.length, 0, "adjust turn must not re-emit prior addedExercises");
    assert.equal(turn2.allAddedExercises.length, 1, "allAddedExercises must preserve kb-swing");
    assert.match(turn2.reply, /Adjusted Kettlebell swing/i);
    assert.doesNotMatch(turn2.reply, /Child/i);
    const flat2 = turn2.session.blocks.flatMap((b) => b.exercises);
    assert.equal(flat2.length, flat1.length);
    assert.equal(flat2[kbFlatIdx].id, "kb-swing");
    assert.equal(flat2[kbFlatIdx].targetSets, kbBefore.targetSets - 1);
    assert.equal(flat2[kbFlatIdx].targetRpe, 6.5);
    assert.match(flat2[kbFlatIdx].dose, new RegExp(`^${kbBefore.loadDisplay}: ${kbBefore.targetSets - 1} × `));

    // 3. Turn 3: "Pain — safe swap" on Coach-added kb-swing swaps THAT station cleanly (never undefined)
    const turn3 = await runCoachTurn({
      userMessage: "This hurts a joint, swap to a safer exercise",
      surface: "player",
      settings: {},
      runtimeCtx: {
        state,
        checkIn,
        sessionConfig,
        gearMode: "equipment",
        equipmentIds: turn2.equipmentIds,
        stationOverrides: turn2.stationOverrides,
        addedExercises: turn2.allAddedExercises,
        activeStationIndex: kbFlatIdx,
        currentSession: turn2.session,
      },
    });
    assert.equal(turn3.addedExercises.length, 0);
    assert.equal(turn3.allAddedExercises.length, 1);
    assert.doesNotMatch(turn3.reply, /undefined/i);
    const flat3 = turn3.session.blocks.flatMap((b) => b.exercises);
    assert.equal(flat3.length, flat1.length);
    assert.notEqual(flat3[kbFlatIdx].id, "kb-swing");
    assert.ok(getExerciseById(flat3[kbFlatIdx].id));
    assert.match(turn3.reply, new RegExp(`Swapped to ${flat3[kbFlatIdx].name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i"));

    // 4. build_tailored_session clears ctx.addedExercises without mutating caller's input array
    const turn4 = await runCoachTurn({
      userMessage: "Make it a 20 min bodyweight session",
      surface: "home",
      settings: {},
      runtimeCtx: {
        state,
        checkIn,
        sessionConfig,
        gearMode: "equipment",
        equipmentIds: turn3.equipmentIds,
        stationOverrides: turn3.stationOverrides,
        addedExercises: callerAddedSnapshot,
        currentSession: turn3.session,
      },
    });
    assert.equal(callerAddedSnapshot.length, 1, "caller addedExercises array must not be mutated");
    assert.equal(turn4.addedExercises.length, 0);
    assert.equal(turn4.allAddedExercises.length, 0);

    // 5. Sync current.dose on ov.sets (ramp hang + repeater + DB prefix) and hangboard ov.targetLoadKg
    const climbState = {
      profile: createDefaultProfile({ primaryPlan: "climb", equipment: ["bm1000", "box"] }),
      sessions: [],
    };
    const climbCtx = {
      state: climbState,
      checkIn,
      sessionConfig: { ...sessionConfig, planId: "climb", effortId: "hard" },
      gearMode: "equipment",
      equipmentIds: ["bm1000", "box"],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
    };
    rebuildWorkingSession(climbCtx);
    const climbFlat = climbCtx.session.blocks.flatMap((b) => b.exercises);
    const rampIdx = climbFlat.findIndex((e) => e.id === "bm-ramp-hang");
    assert.ok(rampIdx >= 0);
    const rampBefore = climbFlat[rampIdx];
    const rampAdj = executeCoachTool("adjust_station_dose", { stationIndex: rampIdx, sets: 2, targetRpe: 6.5 }, climbCtx);
    assert.equal(rampAdj.ok, true);
    const rampAfter = climbCtx.session.blocks.flatMap((b) => b.exercises)[rampIdx];
    assert.equal(rampAfter.targetSets, 2);
    assert.match(rampAfter.dose, /^2 × 10 s/);
    assert.doesNotMatch(rampAfter.dose, /^3 ×/);

    const maxIdx = climbCtx.session.blocks.flatMap((b) => b.exercises).findIndex((e) => e.id === "bm-max-hang");
    assert.ok(maxIdx >= 0);
    const maxAdj = executeCoachTool(
      "adjust_station_dose",
      { stationIndex: maxIdx, sets: 2, targetRpe: 6.5, targetLoadKg: 10, reason: "Lighter hang" },
      climbCtx,
    );
    assert.equal(maxAdj.ok, true);
    const maxAfter = climbCtx.session.blocks.flatMap((b) => b.exercises)[maxIdx];
    assert.equal(maxAfter.targetSets, 2);
    assert.equal(maxAfter.targetLoadKg, 10);
    assert.equal(maxAfter.recommendedLoadKg, 10);
    assert.match(maxAfter.dose, /^2 × 10 s · 4F Half-Crimp \(\+10 kg\)/);

    // Assisted negative hang load must not snap up to positive plates
    const rampLoadAdj = executeCoachTool(
      "adjust_station_dose",
      { stationIndex: rampIdx, targetLoadKg: -10, reason: "Assisted ramp" },
      climbCtx,
    );
    assert.equal(rampLoadAdj.ok, true);
    const rampLoadAfter = climbCtx.session.blocks.flatMap((b) => b.exercises)[rampIdx];
    assert.equal(rampLoadAfter.targetLoadKg, -10);
    assert.equal(rampLoadAfter.recommendedLoadKg, -10);
    assert.match(rampLoadAfter.dose, /\(-10 kg assisted\)/);

    // Repeater + load-prefixed DB dose set-count updates preserve DB pair prefix
    const syntheticRes = validateAndRepairTailoring({
      session: {
        blocks: [
          { exercises: [] },
          {
            exercises: [
              {
                id: "bm-repeaters",
                name: "Beastmaker 7:3 repeaters",
                gear: "Beastmaker 1000",
                dose: "3 sets × 6 reps of 7 s on / 3 s off (+20% BW). Rest 180 s between sets.",
                seconds: 720,
                intervals: { mode: "repeater", workSec: 7, restSec: 3, reps: 6, sets: 3, setRestSec: 180, perSide: false },
              },
              {
                id: "db-floor-press",
                name: "Dumbbell floor press",
                gear: "Dumbbells",
                loadEquipment: "dumbbells",
                loadPair: true,
                loadDisplay: "2×10 kg DB",
                recommendedLoadKg: 20,
                dose: "2×10 kg DB: 3 × 8 reps (leave 2 RIR · RPE 7.5). Rest 60 s.",
                seconds: 180,
              },
            ],
          },
          { exercises: [] },
        ],
      },
      stationOverrides: {
        "1:0": { sets: 2, targetLoadKg: 12.5 },
        "1:1": { sets: 4 },
      },
      state: climbState,
      sessionGear: ["bm1000", "dumbbells"],
      checkIn,
    });
    const repAfter = syntheticRes.session.blocks[1].exercises[0];
    assert.equal(repAfter.targetSets, 2);
    assert.match(repAfter.dose, /^2 sets × 6 reps of 7 s on \/ 3 s off \(\+12\.5 kg\)/);
    const dbAfter = syntheticRes.session.blocks[1].exercises[1];
    assert.equal(dbAfter.targetSets, 4);
    assert.equal(dbAfter.dose, "2×10 kg DB: 4 × 8 reps (leave 2 RIR · RPE 7.5). Rest 60 s.");
    assert.equal(rampBefore.id, "bm-ramp-hang");
  });

  it("clears stale hangboard hold metadata and boxHeightCm when swapping away from Beastmaker or box exercises (R8)", () => {
    const climbState = {
      profile: createDefaultProfile({ primaryPlan: "climb", equipment: ["bm1000", "kettlebells"] }),
      sessions: [],
    };
    climbState.profile.climbingGrade = "7a";
    climbState.profile.benchmarks.bodyweightKg = 70;
    const checkIn = { sleep: 4, energy: 4, soreness: { fingers: 3 } };

    // 1. Swapping bm-max-hang -> kb-goblet-squat via stationOverrides clears all 7 hangboard fields
    const swapHang = validateAndRepairTailoring({
      session: {
        blocks: [
          { exercises: [] },
          {
            exercises: [
              {
                id: "bm-max-hang",
                name: "Beastmaker max hang",
                gear: "Beastmaker 1000",
                boardHoldKey: "large-edge",
                gripType: "4F Half-Crimp",
                holdName: "BM1000 Middle 20 mm 4F Edges",
                edgeMm: 20,
                intensityPct: 90,
                recommendedLoadPctBw: 20,
                gradeRange: "6a–8c",
                dose: "4 × 10 s (+20% BW). Rest 150 s.",
                seconds: 600,
              },
              {
                id: "box-squat",
                name: "Box squat (40 cm)",
                gear: "Plyo box (40×50×60 cm)",
                boxHeightCm: 40,
                dose: "3 × 10 reps. Rest 60 s.",
                seconds: 240,
              },
            ],
          },
          { exercises: [] },
        ],
      },
      stationOverrides: {
        "1:0": { replaceId: "kb-goblet-squat" },
        "1:1": { replaceId: "bodyweight-squat" },
      },
      state: climbState,
      sessionGear: ["kettlebells"],
      checkIn: { sleep: 4, energy: 4, soreness: {} },
    });
    const kbSwapped = swapHang.session.blocks[1].exercises[0];
    assert.equal(kbSwapped.id, "kb-goblet-squat");
    for (const staleKey of [
      "boardHoldKey",
      "gripType",
      "holdName",
      "edgeMm",
      "intensityPct",
      "recommendedLoadPctBw",
      "gradeRange",
      "boxHeightCm",
    ]) {
      assert.equal(kbSwapped[staleKey], undefined, `expected ${staleKey} cleared on kb-goblet-squat`);
    }
    assert.equal(kbSwapped.loadEquipment, "kettlebells");
    assert.ok(kbSwapped.loadDisplay);

    const bwSwapped = swapHang.session.blocks[1].exercises[1];
    assert.equal(bwSwapped.id, "bodyweight-squat");
    assert.equal(bwSwapped.boxHeightCm, undefined, "expected boxHeightCm cleared on bodyweight-squat");

    // 2. Finger soreness guardrail replacing bm-ramp-hang -> forearm-release also clears hangboard fields
    const guardrailSwap = validateAndRepairTailoring({
      session: {
        blocks: [
          { exercises: [] },
          {
            exercises: [
              {
                id: "bm-ramp-hang",
                name: "Beastmaker warm-up ramp",
                gear: "Beastmaker 1000",
                boardHoldKey: "deep-edge",
                gripType: "4F Open / Half-Crimp Ramp",
                holdName: "BM1000 Top Deep 4F Edges",
                edgeMm: 35,
                intensityPct: 60,
                recommendedLoadPctBw: -20,
                gradeRange: "6a–8c",
                dose: "3 × 10 s (-20% BW). Rest 120 s.",
                seconds: 360,
              },
            ],
          },
          { exercises: [] },
        ],
      },
      state: climbState,
      sessionGear: ["bm1000"],
      checkIn,
    });
    const safeEx = guardrailSwap.session.blocks[1].exercises[0];
    assert.equal(safeEx.id, "forearm-release");
    for (const staleKey of [
      "boardHoldKey",
      "gripType",
      "holdName",
      "edgeMm",
      "intensityPct",
      "recommendedLoadPctBw",
      "gradeRange",
    ]) {
      assert.equal(safeEx[staleKey], undefined, `expected ${staleKey} cleared after finger guardrail`);
    }
  });

  it("does not trigger false elbows soreness from forearm exercise names while preserving real forearm/elbow soreness detection", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "climb", equipment: ["bm1000", "bar", "box"] }),
      sessions: [],
    };
    const makeCtx = () => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: {
        planId: "climb",
        climbFocus: "full",
        minutes: 45,
        variantId: "classic",
        effortId: "hard",
        fingerWorkoutId: "a",
        climbingGrade: "7a",
      },
      gearMode: "equipment",
      equipmentIds: ["bm1000", "bar", "box"],
      stationOverrides: {},
      activeStationIndex: 3,
    });

    for (const exPrompt of [
      "No bar, add forearm plank",
      "Add forearm release",
      "Add forearm stretch",
      "Add forearm roll",
    ]) {
      const res = await runCoachTurn({
        userMessage: exPrompt,
        surface: "player",
        settings: {},
        runtimeCtx: makeCtx(),
      });
      assert.equal(res.checkIn?.soreness?.elbows, undefined, `"${exPrompt}" must not set soreness.elbows`);
      assert.equal(res.checkinChanged, false, `"${exPrompt}" must not mark checkinChanged`);
    }

    const addPlankRes = await runCoachTurn({
      userMessage: "No bar, add forearm plank",
      surface: "player",
      settings: {},
      runtimeCtx: makeCtx(),
    });
    assert.equal(addPlankRes.equipmentIds.includes("bar"), false);
    assert.equal(addPlankRes.addedExercises?.[0]?.exercise?.id, "forearm-plank");

    for (const sorePrompt of ["My forearm feels sore", "My forearms are sore", "Elbow pain"]) {
      const res = await runCoachTurn({
        userMessage: sorePrompt,
        surface: "home",
        settings: {},
        runtimeCtx: makeCtx(),
      });
      assert.ok(
        Number(res.checkIn?.soreness?.elbows) >= 2,
        `"${sorePrompt}" must set soreness.elbows >= 2, got ${res.checkIn?.soreness?.elbows}`,
      );
    }

    // adjust_station_dose returns blockIdx/inBlockIdx/id/dose cleanly even if another station is repaired
    const doseCtx = {
      ...makeCtx(),
      changes: [],
      guardrailsApplied: [],
    };
    doseCtx.checkIn = { sleep: 4, energy: 4, motivation: 4, soreness: {} };
    doseCtx.session = {
      blocks: [
        { exercises: [{ id: "unknown-warmup-id", name: "Unknown", gear: "Bodyweight", seconds: 60 }] },
        {
          exercises: [
            { id: "box-incline-push-up", name: "Incline box push-up (60 cm)", gear: "Plyo box (40×50×60 cm)", dose: "3 × 12 reps", targetSets: 3, targetReps: 12, targetRpe: 7, seconds: 180 },
          ],
        },
        { exercises: [{ id: "forearm-release", name: "Forearm release", gear: "Bodyweight", seconds: 60 }] },
      ],
    };
    const doseRes = executeCoachTool(
      "adjust_station_dose",
      { stationIndex: 1, targetRpe: 8.5, reason: "Increase intensity" },
      doseCtx,
    );
    assert.equal(doseRes.ok, true);
    assert.equal(doseRes.blockIdx, 1);
    assert.equal(doseRes.inBlockIdx, 0);
    assert.equal(doseRes.id, "box-incline-push-up");
    assert.equal(doseRes.targetRpe, 8.5);
  });

  it("uses word-boundary ZONE_KEYWORDS matching and strips short-form exercise names without false soreness", async () => {
    const state = {
      profile: createDefaultProfile({ primaryPlan: "climb", equipment: ["bm1000", "bar", "box"] }),
      sessions: [],
    };
    const makeCtx = () => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: {
        planId: "climb",
        climbFocus: "full",
        minutes: 45,
        variantId: "classic",
        effortId: "hard",
        fingerWorkoutId: "a",
        climbingGrade: "7a",
      },
      gearMode: "equipment",
      equipmentIds: ["bm1000", "bar", "box"],
      stationOverrides: {},
      activeStationIndex: 0,
    });

    for (const prompt of [
      "Add fingerboard hang",
      "Add hangboard hang",
      "Add high knee",
      "Add high knees",
      "Add shoulder taps",
      "Add scapula push-up",
      "Add scapular push-ups",
      "Add forearm planks",
    ]) {
      const res = await runCoachTurn({
        userMessage: prompt,
        surface: "home",
        settings: {},
        runtimeCtx: makeCtx(),
      });
      assert.deepEqual(
        res.checkIn?.soreness || {},
        {},
        `"${prompt}" must trigger zero false soreness, got ${JSON.stringify(res.checkIn?.soreness)}`,
      );
      assert.equal(res.checkinChanged, false, `"${prompt}" must not mark checkinChanged`);
      assert.ok(
        Array.isArray(res.addedExercises) && res.addedExercises.length > 0,
        `"${prompt}" should add a matching exercise cleanly`,
      );
    }

    const expectedZones = [
      ["My fingers feel sore", "fingers"],
      ["My forearms are sore", "elbows"],
      ["Elbow pain", "elbows"],
      ["Tendonitis flaring up", "elbows"],
      ["Shoulder pain", "shoulders"],
      ["Knee hurts", "knees"],
      ["My wrists feel sore", "wrists"],
      ["My ankles are tight", "ankles_calves"],
      ["My calves feel sore", "ankles_calves"],
      ["My hips feel sore", "hips"],
    ];
    for (const [sorePrompt, expectedZone] of expectedZones) {
      const res = await runCoachTurn({
        userMessage: sorePrompt,
        surface: "home",
        settings: {},
        runtimeCtx: makeCtx(),
      });
      assert.ok(
        Number(res.checkIn?.soreness?.[expectedZone]) >= 2,
        `"${sorePrompt}" must set soreness.${expectedZone} >= 2, got ${JSON.stringify(res.checkIn?.soreness)}`,
      );
    }
  });

  it("recomputes loadRecipe when Coach swaps or adds positively loaded hangboard exercises", () => {
    const state = {
      profile: createDefaultProfile({
        primaryPlan: "climb",
        climbingGrade: "8a",
        equipment: ["bm1000", "plates"],
      }),
      sessions: [],
    };
    const ctx = {
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: {
        planId: "climb",
        climbFocus: "full",
        minutes: 45,
        variantId: "classic",
        effortId: "standard",
        fingerWorkoutId: "a",
        climbingGrade: "8a",
      },
      gearMode: "equipment",
      equipmentIds: ["bm1000", "plates"],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
      now: Date.now(),
    };

    const swapRes = executeCoachTool(
      "swap_station_exercise",
      { fromExerciseId: "bm-max-hang", toExerciseId: "bm-min-edge", reason: "Target minimum edge" },
      ctx,
    );
    assert.equal(swapRes.ok, true);
    assert.equal(swapRes.newId, "bm-min-edge");
    const swappedEx = ctx.session.blocks.flatMap((b) => b.exercises).find((e) => e.id === "bm-min-edge");
    assert.ok(swappedEx, "expected bm-min-edge in Coach session after swap_station_exercise");
    assert.equal(swappedEx.recommendedLoadKg, 19.5);
    assert.equal(swappedEx.loadRecipe, "20 kg plate");

    const addRes = executeCoachTool(
      "add_session_exercise",
      { exerciseId: "bm-max-hang", block: "main", reason: "Restore max hang" },
      ctx,
    );
    assert.equal(addRes.ok, true);
    const addedMaxHang = ctx.addedExercises?.find((item) => item.exercise?.id === "bm-max-hang")?.exercise;
    assert.ok(addedMaxHang, "expected bm-max-hang added by Coach");
    assert.equal(addedMaxHang.recommendedLoadKg, 35.5);
    assert.equal(addedMaxHang.loadRecipe, "20 + 10 + 5 kg plates");
  });

  it("clears or recomputes loadRecipe in validateAndRepairTailoring when targetId === current.id and plates/vest changes, and returns loadRecipe from adjust_station_dose", () => {
    const state = {
      profile: createDefaultProfile({
        primaryPlan: "climb",
        climbingGrade: "8a",
        equipment: ["bm1000", "plates"],
      }),
      sessions: [],
    };
    const checkIn = { sleep: 4, energy: 4, motivation: 4, soreness: {} };
    const ctx = {
      state,
      checkIn,
      sessionConfig: {
        planId: "climb",
        climbFocus: "full",
        minutes: 45,
        variantId: "classic",
        effortId: "standard",
        fingerWorkoutId: "a",
        climbingGrade: "8a",
      },
      gearMode: "equipment",
      equipmentIds: ["bm1000", "plates"],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
      now: Date.now(),
    };
    const built = rebuildWorkingSession(ctx);
    const maxHangBefore = built.session.blocks.flatMap((b) => b.exercises).find((e) => e.id === "bm-max-hang");
    assert.ok(maxHangBefore);
    assert.equal(maxHangBefore.loadRecipe, "20 + 10 + 5 kg plates");

    // 1. Disabling plates while bm-max-hang keeps targetId === current.id must clear stale loadRecipe
    const repairedNoPlates = validateAndRepairTailoring({
      session: structuredClone(built.session),
      stationOverrides: {},
      state: { profile: createDefaultProfile({ primaryPlan: "climb", climbingGrade: "8a", equipment: ["bm1000"] }) },
      sessionGear: ["bm1000"],
      checkIn,
    });
    const maxAfterNoPlates = repairedNoPlates.session.blocks.flatMap((b) => b.exercises).find((e) => e.id === "bm-max-hang");
    assert.ok(maxAfterNoPlates);
    assert.equal(maxAfterNoPlates.loadRecipe, undefined, "expected stale loadRecipe cleared when plates disabled");

    // 2. Re-enabling plates with targetId === current.id recomputes loadRecipe
    const repairedWithPlates = validateAndRepairTailoring({
      session: structuredClone(repairedNoPlates.session),
      stationOverrides: {},
      state,
      sessionGear: ["bm1000", "plates"],
      checkIn,
    });
    const maxAfterPlates = repairedWithPlates.session.blocks.flatMap((b) => b.exercises).find((e) => e.id === "bm-max-hang");
    assert.equal(maxAfterPlates.loadRecipe, "20 + 10 + 5 kg plates");

    // 3. adjust_station_dose returns updated loadRecipe & recommendedLoadPctBw and clears loadRecipe at 0 kg
    const maxIdx = built.session.blocks.flatMap((b) => b.exercises).findIndex((e) => e.id === "bm-max-hang");
    const adj10 = executeCoachTool(
      "adjust_station_dose",
      { stationIndex: maxIdx, sets: 2, targetRpe: 6.5, targetLoadKg: 10, reason: "Drop to 10 kg" },
      ctx,
    );
    assert.equal(adj10.ok, true);
    assert.equal(adj10.targetLoadKg, 10);
    assert.equal(adj10.loadRecipe, "10 kg plate");
    assert.equal(adj10.recommendedLoadPctBw, 14);

    const adj0 = executeCoachTool(
      "adjust_station_dose",
      { stationIndex: maxIdx, targetLoadKg: 0, reason: "Bodyweight hang" },
      ctx,
    );
    assert.equal(adj0.ok, true);
    assert.equal(adj0.targetLoadKg, 0);
    assert.equal(adj0.loadRecipe, undefined);
    assert.equal(adj0.recommendedLoadPctBw, 0);
  });

  it("supports enriched context/search, difficultyScalePct, planned training tools, and NL intents in local & DeepSeek modes", async () => {
    const state = {
      profile: createDefaultProfile({
        primaryPlan: "climb",
        climbFocus: "full",
        equipment: ["bm1000", "bar", "band", "dumbbells", "plates"],
      }),
      sessions: [],
    };
    const makeCtx = () => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: {
        planId: "climb",
        climbFocus: "full",
        minutes: 35,
        variantId: "classic",
        effortId: "standard",
        fingerWorkoutId: "a",
        climbingGrade: "7a",
      },
      gearMode: "equipment",
      equipmentIds: ["bm1000", "bar", "band", "dumbbells", "plates"],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
      now: Date.UTC(2026, 11, 1, 10, 0, 0),
    });

    // 1. Enriched get_athlete_context
    const ctx1 = makeCtx();
    const athleteCtx = executeCoachTool("get_athlete_context", {}, ctx1);
    assert.equal(athleteCtx.difficultyScalePct, 0);
    assert.ok(athleteCtx.planIntelligence);
    assert.ok(athleteCtx.multiSystemLoad?.muscular);
    assert.ok(athleteCtx.muscleVolumeStatus?.lats_teres);
    assert.ok(athleteCtx.capacityEstimates);
    assert.equal(athleteCtx.orchestratedPlan, null);

    // 2. Enriched search_exercises filters
    const latSearch = executeCoachTool(
      "search_exercises",
      { muscle: "lats_teres", bodyRegion: "upper", minDifficulty: 2, maxDifficulty: 9, limit: 10 },
      makeCtx(),
    );
    assert.ok(latSearch.count >= 1);
    for (const ex of latSearch.exercises) {
      assert.equal(ex.bodyRegion, "upper");
      assert.ok(ex.primaryMuscles.includes("lats_teres") || ex.secondaryMuscles.includes("lats_teres"));
      assert.ok(ex.difficulty >= 2 && ex.difficulty <= 9);
    }

    // 3. build_tailored_session with difficultyScalePct
    const ctxBuild = makeCtx();
    const builtScaled = executeCoachTool(
      "build_tailored_session",
      { planId: "cali", difficultyScalePct: 25, reason: "Push harder" },
      ctxBuild,
    );
    assert.equal(builtScaled.difficultyScalePct, 25);
    assert.equal(ctxBuild.state.profile.difficultyScalePct, 25);

    // 4. get_planned_training, scale_training_difficulty, adjust_planned_microcycle
    const planned = executeCoachTool("get_planned_training", {}, makeCtx());
    assert.equal(planned.ok, true);
    assert.ok(planned.microcycle?.days?.length === 7);
    assert.ok(planned.mesocycleOverview?.weeks?.length === 5);
    assert.ok(planned.muscleVolumeStatus?.lats_teres);
    assert.ok(planned.scientificMethods?.length >= 3);

    const ctxScale = makeCtx();
    const scaled = executeCoachTool("scale_training_difficulty", { deltaPct: -20, reason: "Easier today" }, ctxScale);
    assert.equal(scaled.ok, true);
    assert.equal(scaled.difficultyScalePct, -20);
    assert.ok(scaled.physiologicalChanges.rirDelta >= 0);

    const ctxAdj = makeCtx();
    const adj = executeCoachTool(
      "adjust_planned_microcycle",
      { boostMuscles: ["lats_teres", "hamstrings"], reduceMuscles: ["anterior_delts"], weeklyDifficultyBiasPct: 10 },
      ctxAdj,
    );
    assert.equal(adj.ok, true);
    assert.equal(ctxAdj.mesocycleChanged, true);
    assert.ok(adj.methodsCited.length >= 2);

    // 5. Natural-language offline turns
    const musclesTurn = await runCoachTurn({
      userMessage: "What muscles am I training this week?",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(),
    });
    assert.equal(musclesTurn.mode, "local");
    assert.ok(musclesTurn.skillsUsed.some((s) => s.id === "periodization_planner"));
    assert.match(musclesTurn.reply, /Schoenfeld/i);

    const biasTurn = await runCoachTurn({
      userMessage: "More lats and hamstrings, less shoulders",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(),
    });
    assert.equal(biasTurn.mesocycleChanged, true);
    assert.match(biasTurn.reply, /lats/i);

    const harderTurn = await runCoachTurn({
      userMessage: "Make today 25% harder",
      surface: "home",
      settings: {},
      runtimeCtx: makeCtx(),
    });
    assert.equal(harderTurn.difficultyScalePct, 25);
    assert.match(harderTurn.reply, /\+25%/);
    assert.match(harderTurn.reply, /Zourdos/i);

    const easierTurn = await runCoachTurn({
      userMessage: "Scale down 20%",
      surface: "player",
      settings: {},
      runtimeCtx: makeCtx(),
    });
    assert.equal(easierTurn.difficultyScalePct, -20);
    assert.match(easierTurn.reply, /-20%/);

    // 6. Mocked DeepSeek mode calling scale_training_difficulty
    let callNum = 0;
    const mockFetch = async () => {
      callNum += 1;
      if (callNum === 1) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              model: "deepseek-chat",
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: "",
                    tool_calls: [
                      {
                        id: "call_scale_1",
                        type: "function",
                        function: {
                          name: "scale_training_difficulty",
                          arguments: JSON.stringify({ difficultyScalePct: 30, reason: "Athlete requested +30%" }),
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
            model: "deepseek-chat",
            choices: [
              {
                message: {
                  role: "assistant",
                  content: "Scaled today +30% using Zourdos et al. 2016 RIR autoregulation.",
                },
              },
            ],
          }),
      };
    };

    const dsTurn = await runCoachTurn({
      userMessage: "Make today 30% harder",
      surface: "home",
      settings: { apiKey: "sk-test-123", model: "deepseek-chat" },
      runtimeCtx: makeCtx(),
      fetchImpl: mockFetch,
    });
    assert.equal(dsTurn.mode, "deepseek");
    assert.equal(dsTurn.difficultyScalePct, 30);
    assert.match(dsTurn.reply, /30%/);
  });

  it("can search, inspect, and swap to all 10 mocap overlay exercises", () => {
    const state = {
      profile: createDefaultProfile({
        primaryPlan: "cali",
        equipment: ["band", "dumbbells"],
      }),
      sessions: [],
    };
    const makeCtx = () => ({
      state,
      checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
      sessionConfig: {
        planId: "cali",
        minutes: 35,
        variantId: "classic",
        effortId: "standard",
      },
      gearMode: "equipment",
      equipmentIds: ["band", "dumbbells"],
      stationOverrides: {},
      changes: [],
      guardrailsApplied: [],
      now: Date.UTC(2026, 11, 1, 10, 0, 0),
    });

    for (const [id, ex] of Object.entries(MOCAP_EXERCISES)) {
      const searchRes = executeCoachTool("search_exercises", { query: ex.name, limit: 20 }, makeCtx());
      const found = searchRes.exercises.find((item) => item.id === id);
      assert.ok(found, `search_exercises did not find ${id} by name "${ex.name}"`);
      assert.equal(found.gear, ex.gear, `${id} gear mismatch in search_exercises`);
      assert.ok(Array.isArray(found.primaryMuscles) && found.primaryMuscles.length > 0, `${id} primaryMuscles`);

      const ctxSwap = makeCtx();
      const swapRes = executeCoachTool(
        "swap_station_exercise",
        { stationIndex: 2, toExerciseId: id, reason: `Test swap to ${id}` },
        ctxSwap,
      );
      assert.equal(swapRes.ok, true, `swap_station_exercise failed for ${id}: ${swapRes.error}`);
      assert.equal(swapRes.newId, id);
    }
  });
});

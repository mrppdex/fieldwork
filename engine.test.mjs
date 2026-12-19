import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildSession, climbingGrades, DEFAULT_EQUIPMENT_INVENTORY, effortLevels, equipment, fingerWorkouts, getAvailableLoads, getExerciseById, getExerciseCatalog, getExercisePrescription, getFingerHoldMeta, plans, sessionVariants, snapLoadToInventory, WEIGHTED_EXERCISE_SPECS } from "./engine.mjs";
import { MOCAP_EXERCISES as __MOCAP } from './mocap-exercises.mjs';
const __EXTRA_IDS = Object.keys(__MOCAP);
const __EXTRA = __EXTRA_IDS.length;


const variantIds = sessionVariants.map(({ id }) => id);
const settings = variantIds.flatMap(variant => effortLevels.map(({ id }) => [variant, id]));
const exercises = (blocks) => blocks.flatMap((block) => block.exercises);
const totalSeconds = (blocks) =>
  blocks.reduce((total, block) => total + block.seconds, 0);
const VALID_INTERVAL_MODES = new Set(["repeater", "hang", "emom", "amrap", "circuit", "tabata", "standard"]);

test("catalog exports the plans, equipment, and variants in display order", () => {
  assert.deepEqual(effortLevels.map(({ id }) => id), ['easy', 'standard', 'hard', 'advanced']);
  for (const { name, description } of effortLevels) assert.ok(name && description);
  assert.deepEqual(sessionVariants, [
    { id: "classic", name: "Classic" },
    { id: "variety", name: "Variety" },
    { id: "conditioning", name: "Conditioning" },
  ]);
  assert.deepEqual(
    plans.map(({ id, name }) => [id, name]),
    [
      ["climb", "Climbing & finger strength"],
      ["run", "Runner’s strength"],
      ["cali", "Calisthenics strength & conditioning"],
      ["hands", "Handstand walking"],
    ],
  );
  assert.equal(plans.find(p => p.id === "cali").level, "Beginner to advanced");
  assert.deepEqual(
    equipment.map(({ id }) => id),
    ["bm1000", "bm2000", "pinch", "bar", "band", "bench", "plates", "dumbbells", "kettlebells", "vest", "pulley", "box"],
  );
  for (const plan of plans) {
    for (const field of ["category", "description", "focus", "level"])
      assert.ok(plan[field]);
  }
});

test("every duration and equipment combination fits three timed blocks and the animator catalog", () => {
  const expected = readFileSync(
    new URL("./motion-ids.txt", import.meta.url),
    "utf8",
  )
    .trim()
    .split("\n")
    .map((line) => line.split(" — ")[0]);
  const baseGearIds = ["bm1000", "bm2000", "pinch", "bar", "band"];
  const gearCombos = [];
  for (let mask = 0; mask < (1 << baseGearIds.length); mask++) {
    gearCombos.push(baseGearIds.filter((_, i) => mask & (1 << i)));
  }
  for (const extraGear of [
    ["plates"], ["dumbbells"], ["kettlebells"], ["vest"], ["pulley"],
    ["bench"], ["bench", "dumbbells"], ["box"], ["box", "dumbbells"],
    ["kettlebells", "vest"], ["dumbbells", "pulley"], ["plates", "vest"],
    ["bar", "vest", "pulley"], ["bm1000", "plates", "vest"],
    equipment.map(item => item.id),
  ]) {
    gearCombos.push(extraGear);
  }
  const seen = new Set();
  const classic = new Set();
  const byId = new Map(equipment.map(item => [item.id, item.name]));
  for (const { id } of plans) {
    for (const stage of id === "hands" ? ["floor", "wall", "steps"] : ["floor"]) {
      for (const climbFocus of id === "climb" ? ["full", "fingers"] : [undefined]) {
        for (let minutes = 15; minutes <= 90; minutes += 5) {
          for (const selectedIds of gearCombos) {
            const gear = ["Bodyweight", "Clear wall", ...selectedIds.map(gid => byId.get(gid))];
            const isFingers = id === "climb" && climbFocus === "fingers";
            const hasBoard = minutes >= 30 && (selectedIds.includes("bm1000") || selectedIds.includes("bm2000"));
            const activeSettings = isFingers && hasBoard ? [["classic", "standard"]] : settings;
            for (const [variant, effort] of activeSettings) {
              for (const workout of isFingers ? fingerWorkouts.map(({ id }) => id) : [undefined]) {
                for (const grade of isFingers ? ["6a", "7a", "8c"] : [undefined]) {
                const blocks = buildSession(id, minutes, selectedIds, stage, variant, effort, workout, grade, 70, null, climbFocus);
              assert.equal(blocks.length, 3);
              assert.equal(totalSeconds(blocks), minutes * 60);
              assert.ok(blocks[0].seconds >= 300 && blocks[0].seconds <= 360, `warm-up ${blocks[0].seconds}s out of 5-6m range`);
              for (const block of blocks) {
                assert.ok(block.name && block.exercises.length);
                assert.equal(totalSeconds(block.exercises), block.seconds);
                for (const exercise of block.exercises) {
                  assert.ok(Number.isInteger(exercise.seconds) && exercise.seconds > 0);
                  assert.ok(exercise.name && exercise.cue);
                  assert.match(exercise.dose, /rest \d+ s/i);
                  assert.doesNotMatch(exercise.dose, /up to 0\b|NaN|undefined|null/);
                  assert.ok(gear.includes(exercise.gear), `unexpected gear ${exercise.gear} for ${exercise.id}`);
                  assert.ok(exercise.intervals && VALID_INTERVAL_MODES.has(exercise.intervals.mode), `invalid intervals on ${exercise.id}`);
                  assert.ok(exercise.intervals.workSec > 0 && exercise.intervals.sets >= 1);
                  seen.add(exercise.id);
                  if (variant === "classic") classic.add(exercise.id);
                }
              }
              }
            }
          }
        }
      }
    }
    }
  }
  const expectedSet = new Set(expected);
  for (const id of seen) assert.ok(expectedSet.has(id), `unexpected id ${id}`);
  const regressionOnly = new Set(["march-reach", "good-morning"]);
  const missing = expected.filter(id => !seen.has(id) && !regressionOnly.has(id));
  assert.deepEqual(missing, []);
  assert.ok([...seen].filter(id => !classic.has(id)).length >= 20);
});

test("variants change the work in every plan without changing the default", () => {
  for (const { id } of plans) {
    // Finger sessions are picked by Beastmaker workout, so the style control is hidden there.
    if (id === "fingers") continue;
    const args = [id, 30, ["bm1000", "bar"], "steps"];
    const classic = buildSession(...args, "classic");
    assert.deepEqual(buildSession(...args), classic);
    assert.deepEqual(buildSession(...args, "unknown"), classic);
    const work = variantIds.map(variant => buildSession(...args, variant)[1].exercises.map(({ id }) => id).join(","));
    assert.equal(new Set(work).size, variantIds.length, id);
  }
});

test("supersets rotate through every movement before repeating and mark both sides", () => {
  const [, work] = buildSession("run", 30, []);
  assert.ok(work.groups.length > 1);
  for (const { number, rounds, exercises } of work.groups) {
    assert.ok(rounds > 1);
    const steps = work.exercises.filter(e => e.superset === number);
    assert.deepEqual(steps.map(e => [e.round, e.id]),
      Array.from({ length: rounds }, (_, i) => exercises.map(e => [i + 1, e.id])).flat());
    assert.equal(totalSeconds(steps), totalSeconds(exercises));
  }
  assert.ok(work.exercises.filter(e => e.id === "reverse-lunge").every(e => e.bothSides));
  assert.ok(work.exercises.filter(e => e.id === "calf-raise").every(e => !e.bothSides));
  const [, climbStd] = buildSession("climb", 30, ["bm1000", "pinch"]);
  assert.equal(climbStd.exercises[0].superset, undefined);
  assert.equal(climbStd.exercises[0].id, "bm-ramp-hang");
  assert.equal(climbStd.exercises[1].id, "bm-max-hang");
  assert.ok(climbStd.exercises.some(e => e.id === "pinch-lift"));
  const [, climbEasy] = buildSession("climb", 30, ["bm1000", "pinch"], "floor", "classic", "easy");
  assert.equal(climbEasy.exercises.find(e => e.id === "plate-pinch").bothSides, true);
});

test("standard and unknown effort keep five-argument sessions unchanged", () => {
  for (const { id } of plans) for (const variant of variantIds) {
    const args = [id, 45, equipment.map(item => item.id), 'steps', variant];
    assert.deepEqual(buildSession(...args, 'standard'), buildSession(...args));
    assert.deepEqual(buildSession(...args, 'unknown'), buildSession(...args));
  }
  const [, work] = buildSession('cali', 30, ['bar', 'band']);
  assert.deepEqual(work.exercises.filter(e => e.round === 1).map(e => e.id),
    ['bodyweight-squat', 'push-up', 'band-row', 'dead-bug', 'single-leg-bridge']);
  assert.equal(work.exercises[1].dose, '5–10 controlled reps. Rest 50 s before advancing.');
});

test("trained sessions progress the lifts and accessory work without prescribing max reps", () => {
  const moves = (effort, gear = ['bar', 'band']) => buildSession('cali', 30, gear, 'floor', 'classic', effort)[1].exercises;
  assert.match(moves('easy').find(e => e.id === 'push-up').dose, /4 controlled reps; leave at least 4/);

  const hardWork = moves('hard');
  for (const [id, target, unit] of [['strict-pull-up', 8, 'strict reps'], ['tempo-push-up', 9, 'tempo reps'],
    ['split-squat', 8, 'paused reps per side'], ['bar-dip', 10, 'bar dips'], ['nordic-hamstring', 5, 'slow eccentrics']]) {
    const exercise = hardWork.find(e => e.id === id);
    assert.ok(exercise, `missing ${id} in hard cali`);
    assert.ok(exercise.dose.includes(`up to ${target} ${unit}; leave at least 3 clean reps in reserve`), exercise.dose);
    assert.equal(exercise.bothSides, unit.includes('per side'));
  }
  assert.equal(hardWork.find(e => e.id === 'strict-pull-up').gear, 'Pull-up bar');
  for (const [gear, expectedPull] of [[[], 'prone-w-pull'], [['band'], 'band-row'], [['bar'], 'strict-pull-up']]) {
    assert.ok(moves('hard', gear).some(e => e.id === expectedPull));
    assert.equal(moves('hard', gear).some(e => e.id === 'strict-pull-up'), gear.includes('bar'));
  }

  const advWork = moves('advanced');
  for (const [id, target, unit] of [['pistol-squat', 8, 'reps per side'], ['pseudo-planche-push-up', 12, 'leaned reps'],
    ['archer-pull-up', 6, 'reps per side'], ['bar-dip', 15, 'bar dips'], ['v-up', 16, 'crisp V-ups']]) {
    const exercise = advWork.find(e => e.id === id);
    assert.ok(exercise, `missing ${id} in advanced cali`);
    assert.ok(exercise.dose.includes(`up to ${target} ${unit}; leave at least 2 clean reps in reserve`), exercise.dose);
  }

  for (const effort of ['hard', 'advanced']) {
    const plank = buildSession('hands', 30, [], 'wall', 'variety', effort)[1].exercises.find(e => e.id === 'hardstyle-plank');
    assert.ok(plank.dose.includes(`up to ${effort === 'hard' ? 12 : 20} s per hold`));
    assert.match(plank.dose, /seconds to spare/);
  }
});

test("effort changes neither recovery nor protected handstand practice", () => {
  const gear = equipment.map(({ id }) => id);
  const protectedHandIds = ['bear-weight-shift', 'pike-shoulder-tap', 'wall-handstand', 'wall-handstand-shift', 'handstand-step'];
  for (const { id } of plans) for (const [variant, effort] of settings) for (const stage of ['floor', 'steps']) {
    if (id === 'fingers') continue;
    const args = [id, 35, gear, stage, variant];
    const [warm, work, cool] = buildSession(...args);
    const [w, scaled, c] = buildSession(...args, effort);
    assert.deepEqual(c, cool);
    assert.ok(w.seconds >= 300 && w.seconds <= 360);
    assert.ok(warm.seconds >= 300 && warm.seconds <= 360);
    assert.deepEqual(scaled.groups.flatMap(g => g.exercises.map(e => e.id)), scaled.exercises.filter(e => !e.round || e.round === 1).map(e => e.id));
    if (id === 'hands') {
      const fixedHandIds = ['wall-handstand', 'wall-handstand-shift', 'handstand-step'];
      const stripFixed = list => list.map(e => [e.id, e.seconds]);
      assert.deepEqual(
        stripFixed(scaled.exercises.filter(e => fixedHandIds.includes(e.id))),
        stripFixed(work.exercises.filter(e => fixedHandIds.includes(e.id))),
      );
      assert.deepEqual(
        scaled.exercises.filter(e => protectedHandIds.includes(e.id) && (!e.round || e.round === 1)).map(e => e.id),
        work.exercises.filter(e => protectedHandIds.includes(e.id) && (!e.round || e.round === 1)).map(e => e.id),
      );
    }
  }
});

test("finger sessions follow the chosen Beastmaker workout and keep their prescribed rest", () => {
  const gear = equipment.map(({ id }) => id);
  const hangIds = new Set([
    "bm-ramp-hang", "bm-max-hang", "bm-rfd-pull", "bm-density-hang", "bm-repeaters", "bm-min-edge", "bm-pocket",
    "bm-3f-drag", "bm-sloper-hang", "bm-front2-pocket", "bm-back2-pocket",
    "bm-shallow-pocket", "bm-center-edge", "bm-offset-hang", "bm-one-arm-hang", "bm-mono-hang",
  ]);
  const routines = new Map();
  for (const { id: workout } of fingerWorkouts) {
    for (const grade of ["6a", "7b", "8c"]) {
      for (const boardGear of [["bm1000"], ["bm2000"]]) {
        const [, work] = buildSession("fingers", 45, boardGear, "steps", "classic", "standard", workout, grade);
        const hangs = work.exercises.filter(e => hangIds.has(e.id));
        const distinctKeys = new Set(hangs.map(h => h.boardHoldKey));
        assert.ok(distinctKeys.size >= 4, `workout ${workout} (${grade}, ${boardGear[0]}) must use >= 4 distinct boardHoldKeys, got ${[...distinctKeys].join(",")}`);
      }
    }
    const [warmup, work, cooldown] = buildSession("fingers", 45, gear, "steps", "classic", "standard", workout, "7b");
    const hangs = work.exercises.filter(e => hangIds.has(e.id));
    routines.set(workout, hangs.map(e => e.id).join());
    assert.ok(hangs.length >= 4, `${workout} must include at least 4 distinct holds`);
    assert.ok(new Set(hangs.map(h => h.boardHoldKey)).size >= 4, `${workout} must vary boardHoldKey (>= 4)`);
    assert.ok(warmup.seconds >= 300 && warmup.seconds <= 360);
    assert.equal(work.exercises[0].id, "bm-ramp-hang", workout);
    assert.ok(work.exercises[0].seconds >= 210, workout);
    for (const hang of hangs) {
      assert.equal(hang.gear?.startsWith("Beastmaker"), true, hang.id);
      assert.ok(hang.boardHoldKey && hang.gripType && hang.holdName, `missing hold metadata on ${hang.id}`);
      assert.ok(Number.isFinite(hang.recommendedLoadPctBw), `missing load %BW on ${hang.id}`);
      assert.match(hang.dose, /×/);
      assert.match(hang.dose, /Rest \d+ s/);
      assert.doesNotMatch(hang.dose, /NaN|undefined/);
    }
    assert.ok(!work.exercises.some(e => e.id === "forearm-release"));
    assert.ok(cooldown.exercises.some(e => e.id === "forearm-release"));
  }
  assert.equal(new Set(routines.values()).size, fingerWorkouts.length);

  // Climbing grade (6a–8c) scales loads, edge depths, and advanced hold complexity
  assert.equal(climbingGrades.length, 17);
  assert.equal(climbingGrades[0].id, "6a");
  assert.equal(climbingGrades.at(-1).id, "8c");
  for (let i = 1; i < climbingGrades.length; i++) {
    assert.ok(climbingGrades[i].maxHangPctBw > climbingGrades[i - 1].maxHangPctBw);
  }
  const lowA = buildSession("fingers", 45, ["bm2000"], "floor", "classic", "standard", "a", "6a")[1].exercises;
  const midA = buildSession("fingers", 45, ["bm2000"], "floor", "classic", "standard", "a", "7b")[1].exercises;
  const eliteA = buildSession("fingers", 45, ["bm2000"], "floor", "classic", "standard", "a", "8c")[1].exercises;
  assert.ok(eliteA[1].recommendedLoadPctBw > midA[1].recommendedLoadPctBw);
  assert.ok(midA[1].recommendedLoadPctBw > lowA[1].recommendedLoadPctBw);
  assert.ok(eliteA.some(e => e.id === "bm-one-arm-hang"), "8c workout A should include one-arm recruitment");
  const eliteE = buildSession("fingers", 45, ["bm2000"], "floor", "classic", "standard", "e", "8c")[1].exercises;
  assert.ok(eliteE.some(e => e.id === "bm-one-arm-hang") && eliteE.some(e => e.id === "bm-mono-hang"));
  const lowE = buildSession("fingers", 45, ["bm1000"], "floor", "classic", "standard", "e", "6a")[1].exercises;
  assert.ok(lowE.some(e => e.id === "bm-offset-hang") && !lowE.some(e => e.id === "bm-mono-hang"));

  // Workout K (Explosive RFD & snap pulls) includes bm-rfd-pull with 3s repeater intervals
  const rfdWork = buildSession("fingers", 45, ["bm2000"], "steps", "classic", "standard", "k", "7b")[1];
  const rfdEx = rfdWork.exercises.find(e => e.id === "bm-rfd-pull");
  assert.ok(rfdEx, "expected bm-rfd-pull in workout k");
  assert.equal(rfdEx.intervals?.mode, "repeater");
  assert.equal(rfdEx.intervals?.workSec, 3);
  assert.equal(rfdEx.intervals?.reps, 3);

  // Loads come from the workout, not the session effort.
  const schedule = b => b.exercises.map(e => [e.id, e.dose]);
  for (const { id: workout } of fingerWorkouts) {
    const base = buildSession("fingers", 45, gear, "steps", "variety", "standard", workout);
    for (const { id: effort } of effortLevels) {
      const other = buildSession("fingers", 45, gear, "steps", "variety", effort, workout);
      assert.deepEqual(other.slice(1).map(schedule), base.slice(1).map(schedule), `${workout} ${effort}`);
    }
  }

  // Short sessions shorten rests before they drop sets, and still fill the chosen time.
  const [a30] = [buildSession("fingers", 30, ["bm1000"], "steps", "classic", "standard", "a")[1]];
  const rest30 = Number(a30.exercises[1].dose.match(/Rest (\d+) s/)[1]);
  const rest45 = Number(buildSession("fingers", 45, ["bm1000"], "steps", "classic", "standard", "a")[1].exercises[1].dose.match(/Rest (\d+) s/)[1]);
  assert.ok(rest30 < rest45, `${rest30} < ${rest45}`);
  assert.match(a30.exercises[1].dose, /^\d+ × 10 s/);

  for (const minutes of [30, 45, 60, 90]) {
    const blocks = buildSession("fingers", minutes, gear, "steps", "classic", "standard", "b");
    assert.equal(blocks.reduce((n, b) => n + b.seconds, 0), minutes * 60, String(minutes));
    assert.ok(blocks.every(b => b.exercises.every(e => e.seconds > 0)), String(minutes));
  }

  // Without a board, or under 30 minutes, the plan stays bodyweight and pinch only.
  for (const [minutes, g] of [[30, []], [20, ["bm1000"]], [15, ["bm2000", "pinch"]]]) {
    const all = exercises(buildSession("fingers", minutes, g, "steps", "variety", "standard", "c"));
    assert.ok(!all.some(e => hangIds.has(e.id)), `${minutes} ${g}`);
    assert.ok(all.every(e => e.gear === "Bodyweight" || e.gear === "Pinch block"), `${minutes} ${g}`);
    assert.ok(all.some(e => e.id === "forearm-release"));
  }
});

test("duration defaults, rounds, and clamps to whole minutes", () => {
  for (const [input, expected] of [
    [undefined, 30],
    [NaN, 30],
    [null, 30],
    ["", 30],
    ["no", 30],
    [14, 15],
    [100, 90],
    [30.6, 31],
    ["40", 40],
  ]) {
    assert.equal(totalSeconds(buildSession("run", input)), expected * 60);
  }
  assert.deepEqual(
    buildSession("unknown", 30, ["unknown"]),
    buildSession("climb", 30),
  );
});

test("every variant and effort gates climbing hangs and keeps the fixed first work slot", () => {
  const allHangIds = new Set([
    "board-hang", "bm-ramp-hang", "bm-max-hang", "bm-density-hang", "bm-repeaters",
    "bm-min-edge", "bm-pocket", "bm-3f-drag", "bm-sloper-hang", "bm-front2-pocket",
    "bm-back2-pocket", "bm-shallow-pocket", "bm-center-edge", "bm-offset-hang",
    "bm-one-arm-hang", "bm-mono-hang",
  ]);
  for (const [variant, effort] of settings) {
    for (const [plan, minutes, gear] of [
      ["climb", 29, ["bm1000", "bm2000"]],
      ["climb", 90, ["pinch", "bar", "band"]],
      ...plans.filter(({ id }) => id !== "climb" && id !== "fingers").map(({ id }) => [id, 90, ["bm1000"]]),
    ]) {
      assert.ok(!exercises(buildSession(plan, minutes, gear, "floor", variant, effort)).some(({ id }) => allHangIds.has(id)));
    }
    for (const [gear, name] of [
      [["bm2000", "bm1000", "bar", "pinch", "band"], "Beastmaker 1000"],
      [["bm2000"], "Beastmaker 2000"],
    ]) {
      const [warmup, work] = buildSession("climb", 30, gear, "floor", variant, effort);
      assert.ok(warmup.seconds >= 300 && warmup.seconds <= 360);
      if (effort === "easy") {
        const hangs = work.exercises.filter(({ id }) => id === "board-hang");
        assert.deepEqual(hangs, [work.exercises[0]]);
        assert.equal(hangs[0].gear, name);
        assert.equal(hangs[0].seconds, 360);
        assert.match(hangs[0].cue, /Keep feet on the floor or a stable platform/);
        assert.match(hangs[0].dose, /3 × 5 s.*Rest 90 s between hangs/);
      } else {
        const ramp = work.exercises.find(e => e.id === "bm-ramp-hang");
        assert.ok(ramp, `missing bm-ramp-hang for ${variant} ${effort}`);
        assert.equal(ramp.gear, name);
        assert.equal(work.exercises[0].id, "bm-ramp-hang");
        assert.ok(allHangIds.has(work.exercises[1].id) && work.exercises[1].id !== "board-hang");
        assert.equal(work.exercises[1].gear, name);
        assert.equal(work.exercises[1].superset, undefined);
      }
    }
  }
});

test("each plan has a floor-based option, and handstand steps follow easier skills", () => {
  for (const { id } of plans) {
    const [, work] = buildSession(id, 15, []);
    assert.ok(
      work.exercises.some((exercise) => exercise.gear === "Bodyweight"),
    );
  }
  const progression = [["wall-handstand", 180], ["wall-handstand-shift", 180], ["handstand-step", 240]];
  for (const [variant, effort] of settings) {
    for (const [stage, minutes, skills] of [
      [undefined, 30, 0], ["unknown", 30, 0], ["wall", 30, 2],
      ["steps", 19, 1], ["steps", 20, 2], ["steps", 24, 2], ["steps", 24.5, 3],
    ]) {
      const [, work] = buildSession("hands", minutes, [], stage, variant, effort);
      const gated = work.exercises.filter(({ id }) => id.includes("handstand"));
      assert.deepEqual(gated.map(({ id, seconds }) => [id, seconds]), progression.slice(0, skills));
      assert.deepEqual(work.exercises.slice(0, 2).map(({ id }) => id), ["bear-weight-shift", "pike-shoulder-tap"]);
      assert.deepEqual(work.exercises.slice(2, 2 + skills), gated);
      for (const exercise of gated) assert.match(exercise.cue, /skip this drill and rest/);
    }
  }
});

test("getExerciseCatalog and getExerciseById expose every movement in motion-ids.txt", () => {
  const expected = readFileSync(new URL("./motion-ids.txt", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split(" — ")[0])
    .concat(__EXTRA_IDS)
    .sort();
  const catalog = getExerciseCatalog();
  assert.deepEqual(catalog.map((e) => e.id).sort(), expected);
  assert.equal(catalog.length, 150 + __EXTRA);
  for (const item of catalog) {
    assert.ok(item.name && item.cue && item.gear);
    const lookedUp = getExerciseById(item.id);
    assert.deepEqual(lookedUp, item);
  }
  assert.equal(getExerciseById("does-not-exist"), null);
});

test("Grippy Beastmaker bodyweightKg scaling, leftover vs dose consistency, and 7:3 repeater intervals", () => {
  const [, work60] = buildSession("fingers", 90, ["bm2000", "pinch"], "floor", "classic", "standard", "f", "7b", 60);
  const [, work90] = buildSession("fingers", 90, ["bm2000", "pinch"], "floor", "classic", "standard", "f", "7b", 90);
  const dens60 = work60.exercises.find(e => e.id === "bm-density-hang");
  const dens90 = work90.exercises.find(e => e.id === "bm-density-hang");
  assert.ok(dens60 && dens90);
  assert.equal(dens60.recommendedLoadPctBw, dens90.recommendedLoadPctBw);
  assert.notEqual(dens60.recommendedLoadKg, dens90.recommendedLoadKg);
  assert.ok(Math.abs(dens90.recommendedLoadKg) >= Math.abs(dens60.recommendedLoadKg));

  // bm-ramp-hang and board-hang scale dynamically with bodyweightKg instead of hardcoding 70 kg
  const ramp60 = getFingerHoldMeta("bm-ramp-hang", "Beastmaker 1000", "7a", 60);
  const ramp90 = getFingerHoldMeta("bm-ramp-hang", "Beastmaker 1000", "7a", 90);
  assert.equal(ramp60.recommendedLoadKg, -12);
  assert.equal(ramp90.recommendedLoadKg, -18);

  // Verify leftover seconds never silently desync hang seconds vs dose/intervals
  for (const { id: workout } of fingerWorkouts) {
    for (const minutes of [30, 45, 60, 90]) {
      const blocks = buildSession("fingers", minutes, ["bm2000", "pinch"], "steps", "classic", "standard", workout, "7b", 70);
      assert.equal(totalSeconds(blocks), minutes * 60);
      for (const ex of blocks[1].exercises) {
        if (ex.id.startsWith("bm-") || ex.id.startsWith("pinch-")) {
          const iv = ex.intervals;
          const workPerSet = iv.mode === "repeater"
            ? iv.reps * (iv.workSec + iv.restSec)
            : (iv.perSide && iv.mode === "hang" ? iv.workSec * 2 + 5 : iv.workSec);
          const expectedMin = iv.sets * (workPerSet + iv.setRestSec);
          const setupMatch = ex.dose.match(/\(\+(\d+)\s*s setup\)/);
          const setupSec = setupMatch ? Number(setupMatch[1]) : 0;
          assert.equal(ex.seconds, expectedMin + setupSec, `${workout} ${minutes}m ${ex.id}`);
          assert.ok(ex.dose.includes(`Rest ${iv.setRestSec} s`), `${ex.dose} vs ${iv.setRestSec}`);
        }
      }
    }
  }

  // Verify 7:3 repeater structured intervals
  const [, repWork] = buildSession("climb", 45, ["bm1000", "bar"], "floor", "conditioning", "hard", "a", "7b", 70);
  assert.equal(repWork.exercises[0].id, "bm-ramp-hang");
  assert.equal(repWork.exercises[1].id, "bm-repeaters");
  assert.equal(repWork.exercises[1].intervals.mode, "repeater");
  assert.equal(repWork.exercises[1].intervals.workSec, 7);
  assert.equal(repWork.exercises[1].intervals.restSec, 3);
  assert.equal(repWork.exercises[1].intervals.reps, 6);
});

test("Freeletics conditioning formats, finger-before-conditioning safety, and 90m library reachability", () => {
  // Conditioning formats & high-density rounds on cali, run, climb
  for (const [planId, effort, expectedFmt] of [
    ["cali", "standard", "circuit"],
    ["cali", "hard", "emom"],
    ["cali", "advanced", "amrap"],
    ["run", "hard", "emom"],
    ["climb", "advanced", "amrap"],
  ]) {
    const [, main] = buildSession(planId, 45, ["bm1000", "bar", "pinch"], "floor", "conditioning", effort, "a", "7b", 70);
    assert.equal(main.format, expectedFmt, `${planId} ${effort}`);
    assert.ok(main.benchmarkName, `${planId} ${effort} should expose benchmarkName`);
    assert.ok(main.targetRounds >= 4, `${planId} ${effort} targetRounds=${main.targetRounds}`);
  }

  // Finger safety invariant: heavy Beastmaker / pinch grip must precede conditioning
  const heavyGrip = new Set([
    "board-hang", "bm-ramp-hang", "bm-max-hang", "bm-density-hang", "bm-repeaters",
    "bm-min-edge", "bm-pocket", "bm-3f-drag", "bm-sloper-hang", "bm-front2-pocket",
    "bm-back2-pocket", "bm-shallow-pocket", "bm-center-edge", "bm-offset-hang",
    "bm-one-arm-hang", "bm-mono-hang", "pinch-lift", "pinch-hold",
  ]);
  const condIds = new Set([
    "burpee", "sprawl-jump", "mountain-climber-sprint", "jump-lunge", "jump-squat",
    "slow-mountain-climber", "skater-step", "skater-bound", "pogo-hop", "single-leg-pogo",
    "high-knee-sprint", "step-back-burpee", "jumping-jack", "shadow-boxing", "standing-cross-crunch",
  ]);
  for (const planId of ["climb", "fingers"]) {
    for (const [variant, effort] of settings) {
      const [, main] = buildSession(planId, 45, ["bm2000", "bar", "pinch"], "floor", variant, effort, "d", "7b", 70);
      const firstCond = main.exercises.findIndex(e => condIds.has(e.id));
      if (firstCond !== -1) {
        assert.ok(!main.exercises.slice(firstCond + 1).some(e => heavyGrip.has(e.id)));
      }
    }
  }

  // Verify unilateral per-side drills vs continuous alternating / bilateral drills
  const [, runHard] = buildSession("run", 45, [], "floor", "classic", "hard");
  for (const id of ["bulgarian-split-squat", "single-leg-pogo", "copenhagen-plank"]) {
    const ex = runHard.exercises.find(e => e.id === id);
    assert.ok(ex && ex.bothSides === true && ex.intervals.perSide === true, `${id} should be bothSides=true`);
  }
  const [, runCond] = buildSession("run", 45, [], "floor", "conditioning", "hard");
  for (const id of ["skater-bound", "jump-lunge", "high-knee-sprint"]) {
    const ex = runCond.exercises.find(e => e.id === id);
    assert.ok(ex && ex.bothSides === false && ex.intervals.perSide === false, `${id} continuous alternating should be bothSides=false`);
  }
  const [, caliAdv] = buildSession("cali", 45, ["bar"], "floor", "classic", "advanced");
  for (const id of ["pistol-squat", "archer-pull-up"]) {
    const ex = caliAdv.exercises.find(e => e.id === id);
    assert.ok(ex && ex.bothSides === true && ex.intervals.perSide === true, `${id} should be bothSides=true`);
  }
  const [, climbStd] = buildSession("climb", 45, ["bm1000", "bar"], "floor", "classic", "standard");
  const lockOff = climbStd.exercises.find(e => e.id === "lock-off-pull-up");
  assert.ok(lockOff && lockOff.bothSides === false && lockOff.intervals.perSide === false);

  // Exact app.mjs libraryItems() 90-minute sweep must reach 100% of motion-ids.txt (94 exercises)
  const expected = readFileSync(new URL("./motion-ids.txt", import.meta.url), "utf8")
    .trim().split("\n").map(line => line.split(" — ")[0]).sort();
  const seen = new Set();
  const gears = [[], ...equipment.map(e => [e.id]), equipment.map(e => e.id)];
  for (const p of plans) {
    for (const g of [...gears, ["bench", "dumbbells"]]) {
      for (const climbFocus of p.id === "climb" ? ["full", "fingers"] : [undefined]) {
        const isFingers = p.id === "climb" && climbFocus === "fingers";
        for (const variant of variantIds) {
          for (const level of ["standard", "easy", "hard", "advanced"]) {
            for (const workout of isFingers ? fingerWorkouts.map(w => w.id) : [undefined]) {
              for (const grade of isFingers ? ["6b", "7b", "8b"] : [undefined]) {
                for (const b of buildSession(p.id, 90, g, "steps", variant, level, workout, grade, 70, null, climbFocus)) {
                  for (const e of b.exercises) seen.add(e.id);
                }
              }
            }
          }
        }
      }
    }
  }
  const regressionOnly = new Set(["march-reach", "good-morning"]);
  assert.deepEqual([...seen].sort(), expected.filter(id => !regressionOnly.has(id)));
});

test("catalog bothSides parity across all 94 exercises, bm-mono-hang alignment, and bm-repeaters prescription", () => {
  const motionLines = readFileSync(new URL("./motion-ids.txt", import.meta.url), "utf8")
    .trim().split("\n");
  const monoLine = motionLines.find(l => l.startsWith("bm-mono-hang "));
  assert.ok(monoLine && !/switch sides/i.test(monoLine), "bm-mono-hang in motion-ids.txt must align with bilateral 2-hand mono hang");

  const monoSessionEx = buildSession("fingers", 45, ["bm2000"], "floor", "classic", "standard", "e", "8c")[1]
    .exercises.find(e => e.id === "bm-mono-hang");
  assert.ok(monoSessionEx);
  assert.equal(monoSessionEx.bothSides, false);
  assert.equal(monoSessionEx.intervals.perSide, false);
  assert.equal(getExerciseById("bm-mono-hang").bothSides, false);

  const sessionBothSides = new Map();
  const gears = [[], ...equipment.map(e => [e.id]), equipment.map(e => e.id)];
  for (const p of plans) {
    for (const g of [...gears, ["bench", "dumbbells"]]) {
      for (const climbFocus of p.id === "climb" ? ["full", "fingers"] : [undefined]) {
        const isFingers = p.id === "climb" && climbFocus === "fingers";
        for (const variant of variantIds) {
          for (const level of ["standard", "easy", "hard", "advanced"]) {
            for (const workout of isFingers ? fingerWorkouts.map(w => w.id) : [undefined]) {
              for (const grade of isFingers ? ["6b", "7b", "8b"] : [undefined]) {
                for (const b of buildSession(p.id, 90, g, "steps", variant, level, workout, grade, 70, null, climbFocus)) {
                  for (const e of b.exercises) {
                    sessionBothSides.set(e.id, e.bothSides);
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  for (const item of getExerciseCatalog()) {
    assert.equal(typeof item.bothSides, "boolean", `missing boolean bothSides on ${item.id}`);
    const expectedBothSides = sessionBothSides.has(item.id)
      ? sessionBothSides.get(item.id)
      : getExercisePrescription(item.id).bothSides;
    assert.equal(item.bothSides, expectedBothSides, `catalog bothSides mismatch on ${item.id}`);
  }

  const repRx = getExercisePrescription("bm-repeaters", 315, "Beastmaker 2000", "7b", 70);
  assert.equal(repRx.intervals.mode, "repeater");
  assert.equal(repRx.intervals.workSec, 7);
  assert.equal(repRx.intervals.restSec, 3);
  assert.equal(repRx.intervals.reps, 6);
  assert.equal(repRx.bothSides, false);
});

test("per-side hangs budget 2*work+5 switch and hands conditioning hard/advanced reaches tabata cleanly", () => {
  for (const minutes of [30, 45, 60, 90]) {
    for (const grade of ["6a", "7b", "8a", "8c"]) {
      const [, work] = buildSession("fingers", minutes, ["bm2000", "pinch"], "floor", "classic", "standard", "e", grade, 70);
      for (const ex of work.exercises) {
        if (ex.intervals?.mode === "hang" && ex.intervals.perSide) {
          const iv = ex.intervals;
          const needed = iv.sets * (2 * iv.workSec + 5 + iv.setRestSec);
          assert.ok(needed <= ex.seconds, `${minutes}m ${grade} ${ex.id}: needed ${needed}s > ex.seconds ${ex.seconds}s`);
        }
      }
    }
  }
  const [, climbOffset] = buildSession("climb", 45, ["bm2000"], "floor", "variety", "advanced");
  const offset = climbOffset.exercises.find(e => e.id === "bm-offset-hang");
  assert.ok(offset);
  assert.equal(offset.seconds, offset.intervals.sets * (2 * offset.intervals.workSec + 5 + offset.intervals.setRestSec));

  for (const effort of ["hard", "advanced"]) {
    const [, handsMain] = buildSession("hands", 45, ["bar"], "floor", "conditioning", effort);
    const tabataSteps = handsMain.exercises.filter(e => e.intervals?.mode === "tabata");
    assert.ok(tabataSteps.length >= 1, `hands conditioning ${effort} should emit tabata steps`);
    for (const st of tabataSteps) {
      assert.equal(st.intervals.workSec, 20);
      assert.equal(st.intervals.restSec, 10);
      assert.ok(st.intervals.reps * 30 <= st.seconds, `tabata step exceeds slot ${st.seconds}s`);
    }
  }
});

test("active warm-ups stay strictly 5-6 min, bodyweight-only omits weights, and discrete inventory loads scale with effort", () => {
  for (const { id } of plans) {
    for (const minutes of [15, 30, 45, 60, 90]) {
      const [warm, main] = buildSession(id, minutes, ["bm1000", "kettlebells", "dumbbells", "plates", "vest", "pulley"]);
      assert.ok(warm.seconds >= 300 && warm.seconds <= 360, `${id} ${minutes}m warm-up ${warm.seconds}s`);
      assert.ok(warm.exercises.every(e => e.intervals?.sets === 1), `${id} warm-up should be 1 round`);
      assert.ok(!warm.exercises.some(e => e.id === "march-reach" || e.id === "bm-ramp-hang"));
      if (id === "hands") {
        assert.ok(main.exercises.every(e => !e.loadEquipment), "hands remains bodyweight-focused");
      }
    }
  }

  // Bodyweight-only produces zero weighted/pulley/vest drills
  for (const { id } of plans) {
    const [, main] = buildSession(id, 45, []);
    assert.ok(main.exercises.every(e => !e.loadEquipment), `${id} with [] must have no weighted drills`);
  }

  // Accent-only rule: 1-2 weighted slots in climb/run/cali
  for (const planId of ["climb", "run", "cali"]) {
    const [, main] = buildSession(planId, 35, ["kettlebells", "dumbbells", "plates", "vest", "pulley"]);
    const weightedIds = new Set(main.exercises.filter(e => e.loadEquipment).map(e => e.id));
    assert.ok(weightedIds.size >= 1 && weightedIds.size <= 2, `${planId} weighted slots=${weightedIds.size}`);
    for (const ex of main.exercises.filter(e => e.loadEquipment)) {
      assert.ok(Array.isArray(ex.availableLoadsKg) && ex.availableLoadsKg.includes(ex.recommendedLoadKg));
    }
  }

  // Monotonic discrete effort scaling across KB, DB, plates, vest, pulley
  for (const [gearId, planId] of [["kettlebells", "cali"], ["dumbbells", "cali"], ["plates", "cali"], ["vest", "cali"], ["pulley", "climb"]]) {
    const loads = ["easy", "standard", "hard", "advanced"].map(eff => {
      const [, main] = buildSession(planId, 35, [gearId], "floor", "classic", eff);
      const ex = main.exercises.find(e => e.loadEquipment === gearId);
      assert.ok(ex, `missing ${gearId} exercise in ${planId} ${eff}`);
      assert.ok(ex.availableLoadsKg.includes(ex.recommendedLoadKg));
      return ex.recommendedLoadKg;
    });
    for (let i = 1; i < loads.length; i++) {
      assert.ok(loads[i] >= loads[i - 1], `${gearId} load decreased: ${loads.join(",")}`);
    }
    assert.ok(loads[3] > loads[0], `${gearId} advanced load should exceed easy load: ${loads.join(",")}`);
  }

  // Default inventory check
  assert.deepEqual(getAvailableLoads("kettlebells", DEFAULT_EQUIPMENT_INVENTORY), [6, 12, 20]);
  assert.deepEqual(getAvailableLoads("dumbbells", DEFAULT_EQUIPMENT_INVENTORY, { pair: true }), [10, 20]);
  assert.deepEqual(getAvailableLoads("vest", DEFAULT_EQUIPMENT_INVENTORY), [6, 7, 8, 9, 10]);
});

test("elite Beastmaker workouts (G–J) reuse existing animations and prescribe higher elite loads", () => {
  const eliteIds = ["g", "h", "i", "j"];
  for (const id of eliteIds) {
    const meta = fingerWorkouts.find((w) => w.id === id);
    assert.ok(meta, `missing elite finger workout ${id}`);
    assert.equal(meta.tier, "elite", `workout ${id} must have tier='elite'`);
  }

  const stdA = buildSession("fingers", 60, ["bm2000", "pinch"], "floor", "classic", "standard", "a", "8b")[1].exercises;
  const eliteG = buildSession("fingers", 60, ["bm2000", "pinch"], "floor", "classic", "standard", "g", "8b")[1].exercises;
  const stdMax = stdA.find((e) => e.id === "bm-max-hang");
  const eliteMax = eliteG.find((e) => e.id === "bm-max-hang");
  assert.ok(stdMax && eliteMax, "expected bm-max-hang in both A and G");
  assert.ok(
    eliteMax.recommendedLoadPctBw > stdMax.recommendedLoadPctBw,
    `elite G max hang load (${eliteMax.recommendedLoadPctBw}%) should exceed standard A (${stdMax.recommendedLoadPctBw}%)`,
  );

  const eliteH = buildSession("fingers", 60, ["bm2000"], "floor", "classic", "standard", "h", "8b")[1].exercises;
  assert.ok(eliteH.some((e) => e.id === "bm-shallow-pocket") && eliteH.some((e) => e.id === "bm-mono-hang"));

  const eliteI = buildSession("fingers", 60, ["bm2000", "pinch"], "floor", "classic", "standard", "i", "8b")[1].exercises;
  assert.ok(eliteI.filter((e) => e.intervals?.mode === "repeater").length >= 5, "elite I should run 5 multi-hold repeater stations");

  const eliteJ = buildSession("fingers", 60, ["bm2000", "pinch"], "floor", "classic", "standard", "j", "8b")[1].exercises;
  assert.ok(eliteJ.some((e) => e.id === "bm-one-arm-hang") && eliteJ.some((e) => e.id === "bm-offset-hang") && eliteJ.some((e) => e.id === "bm-sloper-hang"));
});

test("all pinch training exercises mark bothSides: true and intervals.perSide: true across catalog, climb, and fingers sessions", () => {
  const catalog = getExerciseCatalog();
  for (const id of ["pinch-lift", "pinch-hold", "plate-pinch"]) {
    const item = catalog.find((e) => e.id === id);
    assert.ok(item, `missing ${id} in catalog`);
    assert.equal(item.bothSides, true, `${id} must mark bothSides: true in catalog`);
  }

  for (const [effort, expectedId] of [["standard", "pinch-lift"], ["easy", "plate-pinch"]]) {
    const [, work] = buildSession("climb", 45, ["bm1000", "pinch"], "floor", "classic", effort);
    const pinchEx = work.exercises.find((e) => e.id === expectedId);
    assert.ok(pinchEx, `missing ${expectedId} in climb ${effort}`);
    assert.equal(pinchEx.bothSides, true);
    assert.equal(pinchEx.intervals?.perSide, true);
  }

  const [, condWork] = buildSession("climb", 45, ["bm1000", "pinch"], "floor", "conditioning", "hard");
  const condPinch = condWork.exercises.find((e) => e.id === "pinch-hold");
  assert.ok(condPinch);
  assert.equal(condPinch.bothSides, true);
  assert.equal(condPinch.intervals?.perSide, true);

  for (const [fw, expectedId] of [["a", "pinch-lift"], ["d", "pinch-hold"], ["f", "pinch-hold"], ["g", "pinch-lift"]]) {
    const [, fWork] = buildSession("fingers", 45, ["bm2000", "pinch"], "floor", "classic", "standard", fw, "8b");
    const pinchEx = fWork.exercises.find((e) => e.id === expectedId);
    assert.ok(pinchEx, `missing ${expectedId} in fingers workout ${fw}`);
    assert.equal(pinchEx.bothSides, true, `${expectedId} in fingers ${fw} must be bilateral`);
    assert.equal(pinchEx.intervals?.perSide, true, `${expectedId} in fingers ${fw} must have intervals.perSide`);
    assert.match(pinchEx.dose, /per hand/i);
  }
});

test("catalog and built session exercises carry full exercise metadata without clobbering existing fields", () => {
  const catalog = getExerciseCatalog();
  assert.equal(catalog.length, 150 + __EXTRA);
  const requiredFields = [
    "difficulty",
    "skillComplexity",
    "tier",
    "bodyRegion",
    "primaryMuscles",
    "secondaryMuscles",
    "cnsDemand",
    "eccentricLoad",
    "tendonLoad",
    "recoveryHours",
    "stimulusToFatigueRatio",
    "primaryStimulus",
    "doseEnvelope",
  ];
  for (const item of catalog) {
    for (const key of requiredFields) {
      assert.notEqual(item[key], undefined, `${item.id} missing metadata.${key}`);
    }
    assert.ok(Number.isInteger(item.difficulty) && item.difficulty >= 1 && item.difficulty <= 10, `${item.id} difficulty`);
    assert.ok(Array.isArray(item.primaryMuscles) && item.primaryMuscles.length > 0, `${item.id} primaryMuscles`);
    const byId = getExerciseById(item.id);
    assert.equal(byId.difficulty, item.difficulty);
    assert.deepEqual(byId.doseEnvelope, item.doseEnvelope);
  }

  const sections = buildSession("climb", 45, ["bm1000", "bar", "plates"], "floor", "classic", "standard", "a", "7a", 72);
  for (const sec of sections) {
    for (const ex of sec.exercises) {
      assert.ok(Number.isInteger(ex.difficulty) && ex.difficulty >= 1 && ex.difficulty <= 10, `${ex.id} difficulty in session`);
      assert.ok(ex.doseEnvelope && typeof ex.doseEnvelope === "object", `${ex.id} doseEnvelope in session`);
      assert.ok(typeof ex.dose === "string" && ex.dose.length > 0, `${ex.id} dose preserved`);
    }
  }
});

test("mocap overlay exercises: catalog, bothSides, weighted wrist-extensor-curl, prescriptions, and plans: [] non-injection", () => {
  const catalogMap = new Map(getExerciseCatalog().map(item => [item.id, item]));
  const expectedBothSides = {
    "tibialis-raise": false,
    "single-leg-calf-hold": true,
    "bent-knee-soleus-hold": false,
    "pallof-press": true,
    "banded-glute-bridge": false,
    "prone-y-raise": false,
    "band-external-rotation": true,
    "banded-monster-walk": false,
    "alternate-leg-bound": true,
    "wrist-extensor-curl": true,
  };

  assert.equal(__EXTRA_IDS.length, 10);
  for (const id of __EXTRA_IDS) {
    const ex = __MOCAP[id];
    const item = catalogMap.get(id);
    assert.ok(item, `${id} missing from getExerciseCatalog()`);
    assert.equal(getExerciseById(id)?.id, id);
    assert.equal(item.bothSides, expectedBothSides[id], `${id} catalog bothSides mismatch`);

    const rx = getExercisePrescription(id, 180);
    assert.ok(rx, `${id} prescription missing`);
    assert.equal(rx.bothSides, expectedBothSides[id], `${id} rx.bothSides mismatch`);
    assert.equal(rx.intervals.perSide, expectedBothSides[id], `${id} intervals.perSide mismatch`);
    assert.equal(rx.intervals.workSec, ex.dose.effortSec, `${id} workSec mismatch`);
    assert.equal(rx.intervals.restSec, ex.dose.restSec, `${id} restSec mismatch`);
    assert.ok(rx.intervals.sets >= 1 && rx.intervals.sets <= ex.dose.maxSets, `${id} sets out of range`);
    assert.ok(typeof rx.dose === "string" && rx.dose.includes(ex.dose.label), `${id} dose label missing`);
  }

  // wrist-extensor-curl weighted spec & light discrete load snapping
  const spec = WEIGHTED_EXERCISE_SPECS["wrist-extensor-curl"];
  assert.ok(spec, "wrist-extensor-curl missing from WEIGHTED_EXERCISE_SPECS");
  assert.equal(spec.loadEquipment, "dumbbells");
  assert.equal(spec.pair, false);
  for (const effort of ["easy", "standard", "hard", "advanced"]) {
    const snapped = snapLoadToInventory(spec.effortKg[effort], "dumbbells", DEFAULT_EQUIPMENT_INVENTORY, { pair: false });
    assert.equal(snapped, 5, `expected realistic 5 kg light DB for ${effort} on default inventory`);
  }

  // plans: [] exercises are NOT auto-injected into default buildSession() sessions
  for (const { id: planId } of plans) {
    const built = buildSession(planId, 45, ["bm1000", "bar", "band", "dumbbells", "kettlebells", "plates", "vest", "pulley", "bench", "box"]);
    const builtIds = new Set(built.flatMap(sec => sec.exercises.map(e => e.id)));
    for (const id of __EXTRA_IDS) {
      assert.equal(builtIds.has(id), false, `${id} with plans: [] should not auto-inject into ${planId}`);
    }
  }
});

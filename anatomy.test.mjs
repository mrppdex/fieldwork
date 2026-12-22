import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ANATOMY_SEX_OPTIONS,
  ANATOMY_MUSCLE_VIEWS,
  MUSCLE_SHORT_LABELS,
  getMuscleShortLabel,
  normalizeAnatomySex,
  intensityToMuscleColor,
  computeExerciseMuscleIntensities,
  renderLibraryAnatomyPickerSVG,
  renderVitruvianMuscleOverlaySVG,
} from "./anatomy.mjs";
import { EXERCISE_METADATA } from "./exercise-metadata.mjs";
import { CANONICAL_MUSCLE_IDS } from "./science.mjs";

describe("Anatomical Vector Picker & Vitruvian Intensity Engine", () => {
  it("normalizes male/female anatomy options safely", () => {
    assert.deepEqual(ANATOMY_SEX_OPTIONS, ["male", "female"]);
    assert.equal(normalizeAnatomySex("female"), "female");
    assert.equal(normalizeAnatomySex("FEMALE"), "female");
    assert.equal(normalizeAnatomySex("male"), "male");
    assert.equal(normalizeAnatomySex(undefined), "male");
    assert.equal(normalizeAnatomySex("other"), "male");
  });

  it("renders all 18 canonical muscles in both male and female library pickers with distinct silhouettes", () => {
    const counts = Object.fromEntries(CANONICAL_MUSCLE_IDS.map((m, i) => [m, i + 2]));
    const maleSvg = renderLibraryAnatomyPickerSVG({
      sex: "male",
      selectedMuscles: ["lats_teres", "quads"],
      muscleCounts: counts,
    });
    const femaleSvg = renderLibraryAnatomyPickerSVG({
      sex: "female",
      selectedMuscles: ["glutes"],
      muscleCounts: counts,
    });

    assert.ok(maleSvg.includes('data-sex="male"'));
    assert.ok(femaleSvg.includes('data-sex="female"'));
    assert.notEqual(maleSvg, femaleSvg);
    assert.ok(maleSvg.includes("FRONT") && maleSvg.includes("BACK"));

    for (const m of CANONICAL_MUSCLE_IDS) {
      assert.ok(
        maleSvg.includes(`data-anatomy-muscle="${m}"`),
        `male picker missing ${m}`,
      );
      assert.ok(
        femaleSvg.includes(`data-anatomy-muscle="${m}"`),
        `female picker missing ${m}`,
      );
    }

    assert.ok(maleSvg.includes('data-anatomy-muscle="lats_teres" data-selected="true"'));
    assert.ok(maleSvg.includes('data-anatomy-muscle="quads" data-selected="true"'));
    assert.ok(femaleSvg.includes('data-anatomy-muscle="glutes" data-selected="true"'));
  });

  it("computes higher intensity and warmer/redder hue for primary vs secondary and elite vs easy exercises", () => {
    const lowCol = intensityToMuscleColor(0.2);
    const highCol = intensityToMuscleColor(0.95);
    assert.ok(lowCol.hue > highCol.hue, "peak intensity should shift hue toward coral/crimson");
    assert.equal(lowCol.tier, "low");
    assert.equal(highCol.tier, "peak");

    const easyMob = computeExerciseMuscleIntensities("wrist-rock", { difficultyScalePct: -25 });
    const elitePull = computeExerciseMuscleIntensities("archer-pull-up", { difficultyScalePct: 30 });

    const easyTop = easyMob.ranked[0];
    const eliteTop = elitePull.ranked[0];
    assert.ok(eliteTop.intensity > easyTop.intensity);
    assert.ok(eliteTop.color.hue < easyTop.color.hue);

    if (elitePull.ranked.some((m) => m.role === "secondary")) {
      const prim = elitePull.ranked.find((m) => m.role === "primary");
      const sec = elitePull.ranked.find((m) => m.role === "secondary");
      assert.ok(prim.intensity > sec.intensity);
      assert.ok(prim.color.hue < sec.color.hue);
    }
  });

  it("renders Vitruvian-style Front + Back overlay with circle/square geometry and colored active muscles", () => {
    for (const id of ["bm-max-hang", "bulgarian-split-squat", "archer-pull-up", "wall-handstand"]) {
      for (const sex of ["male", "female"]) {
        const html = renderVitruvianMuscleOverlaySVG(id, { sex, difficultyScalePct: 15 });
        assert.ok(html.includes("vitruvian-muscle-svg"));
        assert.ok(html.includes(`<circle `));
        assert.ok(html.includes(`<rect `));
        assert.ok(html.includes(`data-sex="${sex}"`));
        assert.ok(html.includes("vitruvian-muscle-active"));
        assert.ok(html.includes("FRONT") && html.includes("BACK"));
      }
    }
  });

  it("computes valid active muscles and non-empty Vitruvian SVG overlays for all 10 mocap overlay exercises", () => {
    const newMocapIds = [
      "tibialis-raise",
      "single-leg-calf-hold",
      "bent-knee-soleus-hold",
      "pallof-press",
      "banded-glute-bridge",
      "prone-y-raise",
      "band-external-rotation",
      "banded-monster-walk",
      "alternate-leg-bound",
      "wrist-extensor-curl",
    ];
    for (const id of newMocapIds) {
      const result = computeExerciseMuscleIntensities(id);
      assert.ok(result.ranked.length > 0, `${id} should have active muscles`);
      assert.ok(
        result.ranked.some((m) => m.role === "primary" && m.intensity > 0),
        `${id} should have at least one primary muscle with positive intensity`,
      );
      for (const sex of ["male", "female"]) {
        const svg = renderVitruvianMuscleOverlaySVG(id, { sex });
        assert.ok(svg.length > 0, `${id} (${sex}) should render non-empty SVG`);
        assert.ok(svg.includes("vitruvian-muscle-svg"), `${id} (${sex}) missing vitruvian-muscle-svg`);
        assert.ok(svg.includes("vitruvian-muscle-active"), `${id} (${sex}) missing active muscle highlight`);
      }
    }
  });

  it("exposes 18 unique short labels (zero Anterior collision), smooth atlas SVGs, and monotonic Primary vs Secondary Vitruvian hue separation", () => {
    assert.equal(CANONICAL_MUSCLE_IDS.length, 18);
    const shortSet = new Set();
    for (const m of CANONICAL_MUSCLE_IDS) {
      const s = getMuscleShortLabel(m);
      assert.equal(typeof s, "string", `${m} short label must be string`);
      assert.ok(s.trim().length > 0 && s.trim() !== "Anterior", `${m} invalid/ambiguous short label: ${s}`);
      assert.equal(MUSCLE_SHORT_LABELS[m], s, `${m} MUSCLE_SHORT_LABELS mismatch`);
      assert.ok(["front", "back", "both"].includes(ANATOMY_MUSCLE_VIEWS[m]), `${m} invalid view mapping`);
      shortSet.add(s);
    }
    assert.equal(shortSet.size, 18, `Expected 18 unique short labels, got ${shortSet.size}`);
    assert.notEqual(getMuscleShortLabel("anterior_delts"), getMuscleShortLabel("core_anterior"));
    assert.equal(ANATOMY_MUSCLE_VIEWS.finger_flexors, "front");
    assert.equal(ANATOMY_MUSCLE_VIEWS.triceps, "back");
    assert.equal(ANATOMY_MUSCLE_VIEWS.lower_back_erectors, "back");

    // Both Male & Female pickers include all 18 canonical muscles, smooth Bezier contours, and atlas guide lines
    const counts = Object.fromEntries(CANONICAL_MUSCLE_IDS.map((m) => [m, { total: 5, primary: 2, secondary: 3 }]));
    for (const sex of ["male", "female"]) {
      const svg = renderLibraryAnatomyPickerSVG({ sex, selectedMuscles: ["core_obliques"], muscleCounts: counts });
      assert.ok(svg.includes("anatomy-atlas-lines"), `${sex} picker missing anatomical guide lines`);
      assert.ok(/\bC\s*-?\d/.test(svg), `${sex} picker missing smooth cubic Bezier muscle contours`);
      for (const m of CANONICAL_MUSCLE_IDS) {
        assert.ok(svg.includes(`data-anatomy-muscle="${m}"`), `${sex} picker missing ${m}`);
      }
    }

    // Strictly monotonic cooler-to-warmer hue ramp across [0..1]
    let prevHue = Infinity;
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const col = intensityToMuscleColor(t);
      assert.ok(col.hue <= prevHue, `Hue ramp non-monotonic at t=${t}: ${col.hue} > ${prevHue}`);
      prevHue = col.hue;
    }

    // Across all 160 exercises, every primary muscle has higher intensity & warmer (lower) hue than every secondary muscle
    for (const id of Object.keys(EXERCISE_METADATA)) {
      const { ranked } = computeExerciseMuscleIntensities(id);
      const primaries = ranked.filter((m) => m.role === "primary");
      const secondaries = ranked.filter((m) => m.role === "secondary");
      assert.ok(primaries.length >= 1, `${id} missing primary muscle intensity`);
      if (secondaries.length) {
        const minPrimI = Math.min(...primaries.map((m) => m.intensity));
        const maxSecI = Math.max(...secondaries.map((m) => m.intensity));
        assert.ok(minPrimI > maxSecI, `${id}: primary intensity ${minPrimI} <= secondary ${maxSecI}`);
        const maxPrimHue = Math.max(...primaries.map((m) => m.color.hue));
        const minSecHue = Math.min(...secondaries.map((m) => m.color.hue));
        assert.ok(maxPrimHue < minSecHue, `${id}: primary hue ${maxPrimHue} not warmer than secondary hue ${minSecHue}`);
      }
    }

    // Vitruvian overlay legends render unambiguous short names (never truncated "Anterior 63%")
    for (const id of ["forearm-plank", "bicycle-crunch", "db-bench-press"]) {
      for (const sex of ["male", "female"]) {
        const svg = renderVitruvianMuscleOverlaySVG(id, { sex });
        assert.ok(!/>\s*Anterior\s+\d+%/.test(svg), `${id} (${sex}) Vitruvian legend truncated to ambiguous "Anterior"`);
      }
    }
  });
});

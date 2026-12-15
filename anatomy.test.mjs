import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ANATOMY_SEX_OPTIONS,
  normalizeAnatomySex,
  intensityToMuscleColor,
  computeExerciseMuscleIntensities,
  renderLibraryAnatomyPickerSVG,
  renderVitruvianMuscleOverlaySVG,
} from "./anatomy.mjs";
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
});

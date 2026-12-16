import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  MOCAP_EXERCISES,
  MOCAP_MOTIONS_3D,
  MOCAP_SCHEMA_VERSION,
} from './mocap-exercises.mjs';
import {
  buildMotion3DFromData,
  demoMotion3D,
  mountCustomMotion3D,
} from './viewer3d.mjs';
import { demoSVG, getDemoMotion } from './demos.mjs';
import {
  buildSession,
  getExerciseById,
  getExerciseCatalog,
  getExercisePrescription,
} from './engine.mjs';
import {
  buildAdaptiveSession,
  createDefaultProfile,
  EXERCISE_PROFILES,
  parseSetsAndTargetsFromDose,
} from './adaptive.mjs';

function makeSampleNativeMotion(label = 'mocap test squat', seconds = 2.4) {
  const frameA = {
    j: [
      [0, 114, 15], [-3, 89, 16], [3, 68, 15],
      [0, 114, -15], [-3, 89, -16], [3, 68, -15],
      [0, 71, 9], [4, 37, 9], [0, 5, 9], [14, 4, 9],
      [0, 71, -9], [4, 37, -9], [0, 5, -9], [14, 4, -9],
      [0, 71, 0], [0, 114, 0], [0, 131, 0],
    ],
    cf: [1, 0, 0],
  };
  const frameB = {
    j: [
      [0, 84, 15], [10, 65, 16], [18, 52, 15],
      [0, 84, -15], [10, 65, -16], [18, 52, -15],
      [0, 46, 9], [14, 32, 9], [0, 5, 9], [14, 4, 9],
      [0, 46, -9], [14, 32, -9], [0, 5, -9], [14, 4, -9],
      [0, 46, 0], [0, 84, 0], [0, 100, 0],
    ],
    cf: [1, 0, 0],
  };
  return {
    label,
    seconds,
    once: false,
    view: 'side',
    surface: false,
    still: 0,
    times: [0, 0.5, 1],
    frames: [frameA, frameB, frameA],
  };
}

function makeSampleDemo2D() {
  const poseA = [
    [[160, 60], [160, 85], [160, 105]],
    [[160, 105], [162, 138], [160, 170], [175, 170]],
    [[156, 60], [156, 85], [156, 105]],
    [[156, 105], [158, 138], [156, 170], [171, 170]],
  ];
  const poseB = [
    [[155, 85], [170, 95], [182, 100]],
    [[155, 128], [174, 140], [160, 170], [175, 170]],
    [[151, 85], [166, 95], [178, 100]],
    [[151, 128], [170, 140], [156, 170], [171, 170]],
  ];
  return {
    view: 'side',
    seconds: 2.4,
    once: false,
    still: 1,
    times: [0, 0.5, 1],
    frames: [poseA, poseB, poseA],
  };
}

function makeMockMountHarness() {
  const gl = new Proxy({
    NO_ERROR: 0,
    isContextLost: () => false,
    getError: () => 0,
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getUniformLocation: (_, name) => name,
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  const makeNode = (tag) => {
    const node = {
      tagName: tag.toUpperCase(),
      style: {},
      className: '',
      childNodes: [],
      attributes: {},
      textContent: '',
      listeners: {},
      setAttribute(k, v) { this.attributes[k] = String(v); },
      append(...kids) { this.childNodes.push(...kids); },
      replaceChildren(...kids) { this.childNodes = [...kids]; },
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
      removeEventListener(type, fn) {
        if (this.listeners[type]) this.listeners[type] = this.listeners[type].filter(f => f !== fn);
      },
      getContext: (kind) => (kind === 'webgl' ? gl : null),
    };
    return node;
  };
  let nextId = 1;
  const win = {
    requestAnimationFrame: () => nextId++,
    cancelAnimationFrame() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  const doc = {
    defaultView: win,
    createElement: makeNode,
  };
  const container = makeNode('div');
  container.ownerDocument = doc;
  return { container };
}

describe('Mocap overlay integration', () => {
  const initialMotions = { ...MOCAP_MOTIONS_3D };
  const initialExercises = { ...MOCAP_EXERCISES };
  const initialExtraCount = Object.keys(initialExercises).length;

  beforeEach(() => {
    for (const k of Object.keys(MOCAP_MOTIONS_3D)) delete MOCAP_MOTIONS_3D[k];
    for (const k of Object.keys(MOCAP_EXERCISES)) delete MOCAP_EXERCISES[k];
  });

  afterEach(() => {
    for (const k of Object.keys(MOCAP_MOTIONS_3D)) delete MOCAP_MOTIONS_3D[k];
    for (const k of Object.keys(MOCAP_EXERCISES)) delete MOCAP_EXERCISES[k];
    Object.assign(MOCAP_MOTIONS_3D, initialMotions);
    Object.assign(MOCAP_EXERCISES, initialExercises);
  });

  it('keeps baseline 150 exercises unchanged when overlay is empty', () => {
    assert.equal(MOCAP_SCHEMA_VERSION, '1.0.0');
    assert.equal(Object.keys(MOCAP_MOTIONS_3D).length, 0);
    assert.equal(Object.keys(MOCAP_EXERCISES).length, 0);
    assert.equal(getExerciseCatalog().length, 150 + initialExtraCount);
    assert.equal(Object.keys(EXERCISE_PROFILES).length, 150 + Object.keys(initialExercises).filter(k => initialExercises[k]?.profile).length);

    const pushUp3D = demoMotion3D('push-up');
    assert.ok(pushUp3D);
    assert.equal(typeof pushUp3D.at(0), 'object');
    assert.match(demoSVG('push-up'), /^<svg /);
  });

  it('prioritizes MOCAP_MOTIONS_3D overrides over built-in MOTIONS_3D', () => {
    const baseline = demoMotion3D('push-up');
    assert.notEqual(baseline.label, 'mocap override push up');

    MOCAP_MOTIONS_3D['push-up'] = makeSampleNativeMotion('mocap override push up', 3.5);
    const overridden = demoMotion3D('push-up');
    assert.equal(overridden.label, 'mocap override push up');
    assert.equal(overridden.seconds, 3.5);
    assert.equal(overridden.at(0).length, 4);
  });

  it('registers new exercises across viewer3d, demos, engine, and adaptive', () => {
    const id = 'mocap-test-squat';
    MOCAP_MOTIONS_3D[id] = makeSampleNativeMotion('Mocap test squat', 2.4);
    MOCAP_EXERCISES[id] = {
      id,
      name: 'Mocap test squat',
      cue: 'Sit back smoothly and drive through midfoot.',
      gear: 'Bodyweight',
      dose: { kind: 'sets', label: '8–12 controlled reps', effortSec: 35, restSec: 60, maxSets: 4 },
      bothSides: false,
      plans: ['cali'],
      slot: 'work',
      profile: {
        pattern: 'squat',
        stressZones: ['knees', 'hips'],
        unit: 'reps',
        defaultReps: 10,
        metabolicWeight: 1.1,
        regressions: ['bodyweight-squat'],
        progressions: [],
        jointFriendlySwaps: { knees: 'single-leg-bridge' },
      },
      demo2d: makeSampleDemo2D(),
    };

    // viewer3d
    const m3d = demoMotion3D(id);
    assert.equal(m3d.label, 'Mocap test squat');
    assert.equal(m3d.at(0.5).length, 4);

    // demos
    const m2d = getDemoMotion(id);
    assert.equal(m2d.label, 'Mocap test squat');
    assert.equal(m2d.frames.length, 3);
    const svg = demoSVG(id);
    assert.match(svg, new RegExp(`data-exercise-demo="${id}"`));

    // engine
    assert.equal(getExerciseCatalog().length, 150 + initialExtraCount + 1);
    const item = getExerciseById(id);
    assert.equal(item.name, 'Mocap test squat');
    assert.equal(item.gear, 'Bodyweight');
    const rx = getExercisePrescription(id, 180);
    assert.ok(rx.dose.includes('8–12 controlled reps'));
    assert.equal(rx.intervals.workSec, 35);

    const caliSession = buildSession('cali', 30, []);
    const caliIds = caliSession.flatMap(s => s.exercises.map(e => e.id));
    assert.ok(caliIds.includes(id), 'expected new mocap exercise in matching cali session');

    const runSession = buildSession('run', 30, []);
    const runIds = runSession.flatMap(s => s.exercises.map(e => e.id));
    assert.equal(runIds.includes(id), false, 'non-matching plan should not include cali-only mocap exercise');

    // adaptive
    const parsed = parseSetsAndTargetsFromDose({ id, dose: rx.dose });
    assert.equal(parsed.targetReps, 10);
    const profile = createDefaultProfile({ planId: 'cali', minutes: 30, equipment: [] });
    const adaptiveSession = buildAdaptiveSession({ profile, planId: 'cali', minutes: 30, equipmentIds: [] });
    const adaptiveIds = adaptiveSession.blocks.flatMap(b => b.exercises.map(e => e.id));
    assert.ok(adaptiveIds.includes(id));
  });

  it('gates injected mocap exercises by required gear', () => {
    const id = 'mocap-bar-hang';
    MOCAP_EXERCISES[id] = {
      id,
      name: 'Mocap bar hang',
      cue: 'Hang with packed shoulders.',
      gear: 'Pull-up bar',
      dose: { kind: 'sets', label: '20 s hang', effortSec: 20, restSec: 60, maxSets: 3 },
      bothSides: false,
      plans: ['cali'],
      slot: 'work',
    };

    const withoutBar = buildSession('cali', 30, []);
    assert.equal(withoutBar.flatMap(s => s.exercises.map(e => e.id)).includes(id), false);

    const withBar = buildSession('cali', 30, ['bar']);
    assert.equal(withBar.flatMap(s => s.exercises.map(e => e.id)).includes(id), true);
  });

  it('builds and mounts custom motion previews with assetBase support', () => {
    const sample = makeSampleNativeMotion('Live studio preview', 2.0);
    const built = buildMotion3DFromData('live-preview', sample);
    assert.equal(built.label, 'Live studio preview');
    assert.equal(built.seconds, 2.0);
    assert.equal(built.at(0).length, 4);

    const { container } = makeMockMountHarness();
    const cleanup = mountCustomMotion3D(container, sample, { assetBase: '/fieldwork/' });
    assert.equal(typeof cleanup, 'function');
    assert.equal(container.childNodes.length, 1);
    cleanup();
  });

  it('exposes all 10 initial mocap overlay exercises in catalog, profiles, and prescriptions without auto-injection', () => {
    Object.assign(MOCAP_MOTIONS_3D, initialMotions);
    Object.assign(MOCAP_EXERCISES, initialExercises);

    const ids = Object.keys(initialExercises);
    assert.equal(ids.length, 10);
    const catalogIds = new Set(getExerciseCatalog().map(ex => ex.id));
    for (const id of ids) {
      assert.equal(catalogIds.has(id), true, `${id} missing from catalog`);
      assert.ok(EXERCISE_PROFILES[id], `${id} missing from EXERCISE_PROFILES`);
      const rx = getExercisePrescription(id, 180);
      assert.ok(rx, `${id} missing prescription`);
      assert.deepEqual(initialExercises[id].plans, [], `${id} expected plans: []`);
    }
    const bound = getExerciseById('alternate-leg-bound');
    assert.equal(bound?.bothSides, true);
    assert.equal(getExercisePrescription('alternate-leg-bound', 180)?.intervals?.perSide, true);
  });
});

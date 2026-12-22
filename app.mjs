import {
  plans,
  equipment,
  DEFAULT_EQUIPMENT_INVENTORY,
  normalizeInventory,
  getAvailableLoads,
  formatLoadDisplay,
  formatPlateRecipe,
  buildSession,
  sessionVariants,
  effortLevels,
  fingerWorkouts,
  climbingGrades,
  getExerciseById,
  getExerciseCatalog,
  getFingerHoldMeta,
  getExercisePrescription,
  decorateExerciseWithLoad,
} from "./engine.mjs";
import {
  TRAINING_GOALS,
  EXPERIENCE_TIERS,
  BODY_ZONES,
  DEFAULT_CHECKIN,
  EXERCISE_PROFILES,
  migrateState,
  generateMesocycle,
  materializePlannedMicrocycle,
  buildAdaptiveSession,
  evaluateSetAutoregulation,
  recordCompletedSession,
  recordExerciseLog,
  filterEffectiveMemories,
  computeAnalytics,
  computeDashboardStats,
  getHoldStats,
  exportBackup,
  importBackup,
  createDefaultProfile,
  hasEquipmentFor,
  parseSetsAndTargetsFromDose,
  applySwappedExerciseMeta,
  buildAlternatives,
  getOrchestratedSessionForDate,
  normalizeCoachScheduleBlocks,
  resolveMesocycleCurrentWeek,
} from "./adaptive.mjs";
import {
  DEEPSEEK_MODELS,
  GEMINI_MODELS,
  DEFAULT_BASE_URL,
  DEFAULT_GEMINI_BASE_URL,
  normalizeCoachSettings,
  getModelDisplayLabel,
  testDeepSeekConnection,
} from "./coach/deepseek.mjs";
import {
  validateAndRepairTailoring,
  isExerciseCompatibleWithGear,
  findSafeReplacement,
  isFingerHangExercise,
} from "./coach/validator.mjs";
import {
  runCoachTurn,
  buildLocalProgressDigest,
  generateCoachProgressDigest,
  buildLocalPostSessionDebrief,
  generatePostSessionDebrief,
  detectMemoryCandidates,
} from "./coach/harness.mjs";
import { createFieldworkSyncBridge } from "./sync.mjs";
import {
  SCIENTIFIC_METHODS_REGISTRY,
  MUSCLE_TAXONOMY,
  CANONICAL_MUSCLE_IDS,
  DIFFICULTY_SNAP_LANDMARKS,
  clampDifficultyScalePct,
  effortToDifficultyScalePct,
  difficultyScalePctToEffortId,
  computeDifficultyScaleAdjustment,
  computeMuscleVolumeAndRecovery,
} from "./science.mjs";
import { getExerciseMetadata, EXERCISE_TIERS, PRIMARY_STIMULI } from "./exercise-metadata.mjs";
import {
  normalizeAnatomySex,
  getMuscleShortLabel,
  renderLibraryAnatomyPickerSVG,
  renderVitruvianMuscleOverlaySVG,
} from "./anatomy.mjs";
import {
  normalizeFieldworkSessionToLoadEvent,
  summarizePeerLoadForFieldwork,
} from "./coach/crossApp.mjs";
import { mountDemo3D } from "./viewer3d.mjs";
import { demoSVG, boardGuideSVG, getBoardHoldSpec } from "./demos.mjs";
import {
  FIELDWORK_APP_META,
  formatFieldworkVersionLabel,
  refreshFieldworkAppMeta,
} from "./meta.mjs";
import {
  icon,
  bodyMapSVG,
  handPulleySVG,
  readinessRingSVG,
  timerRingSVG,
  TIMER_RING_RADIUS,
  gripRadarSVG,
  mesocycleWaveSVG,
} from "./icons.mjs";

const main = document.querySelector("#main") || document.querySelector("main");
const playerDialog = document.querySelector("#player");
const equipPromptDialog = document.querySelector("#equip-prompt");
const viewerDialog = document.querySelector("#viewer");
const cmdkDialog = document.querySelector("#cmdk");
const coachSettingsDialog = document.querySelector("#coach-settings");
const $ = (sel, root = document) => root.querySelector(sel);

const titleFor = {
  climb: "Climbing",
  run: "Running",
  cali: "Calisthenics",
  hands: "Handstand",
  fingers: "Fingers",
};

const shortProtocolLabel = {
  a: "A · Max Force",
  b: "B · Multi-Grip",
  c: "C · Min Edge",
  d: "D · 7:3 Repeaters",
  e: "E · 1-Arm / Offset",
  f: "F · Density Hangs",
  g: "G · Elite 1-Arm & Micro",
  h: "H · Elite Pockets & Monos",
  i: "I · Elite Hard Repeaters",
  j: "J · Elite Sloper & Offset",
  k: "K · RFD Snap Pulls",
};

const handstandStages = {
  floor: [
    "Floor drills",
    "Build wrist tolerance, shoulder support, and controlled weight transfer.",
  ],
  wall: [
    "Wall holds & shifts",
    "Choose this only if you have a clear wall and can walk up and down safely.",
  ],
  steps: [
    "Freestanding steps",
    "Choose this only if you already hold a steady freestanding handstand and can exit reliably.",
  ],
};

const SORENESS_LABELS = ["Clear", "Tight", "Sore", "Pain"];
const blockLabels = ["Active warm-up", "Main block", "Cool-down"];
const blockShort = ["Warm-up", "Main", "Cool-down"];
const planById = (id) => plans.find((p) => p.id === id) || plans[0];
const effortById = (id) => effortLevels.find((l) => l.id === id) || effortLevels[1];
const gradeById = (id) =>
  climbingGrades.find((g) => g.id === id) ||
  climbingGrades.find((g) => g.id === "7a") ||
  climbingGrades[0];

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// ============================================================================
// Storage & State Migration
// ============================================================================

function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(`fieldwork.${key}`);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

let noticeTimer;
function notice(text) {
  const el = $("#notice");
  if (!el) return;
  el.textContent = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    if (el.textContent === text) el.textContent = "";
  }, 4200);
}

let suppressSyncSchedule = false;
function writeStorage(key, value) {
  try {
    localStorage.setItem(`fieldwork.${key}`, JSON.stringify(value));
    if (!suppressSyncSchedule && key !== "crossAppCache") {
      syncBridge?.schedulePush?.();
    }
    return true;
  } catch {
    notice("Storage is unavailable. Changes will last only in this tab.");
    return false;
  }
}

function loadInitialState() {
  const legacySetup = readStorage("setup", null);
  const legacySessions = readStorage("sessions", []);
  const adaptiveState = readStorage("adaptive.v2", null);
  const setupWithBw =
    legacySetup &&
    typeof legacySetup === "object" &&
    legacySetup.bodyweightKg != null &&
    !legacySetup.benchmarks
      ? { ...legacySetup, benchmarks: { bodyweightKg: legacySetup.bodyweightKg } }
      : legacySetup;
  return migrateState({
    setup: setupWithBw,
    sessions: legacySessions,
    adaptiveState,
  });
}

let state = loadInitialState();

function persistState() {
  state = {
    ...state,
    profile: {
      ...state.profile,
      difficultyScalePct: clampDifficultyScalePct(sessionDifficultyScalePct),
    },
  };
  const ok = writeStorage("adaptive.v2", state);
  writeStorage("setup", {
    plan: sessionPlanId,
    climbFocus: sessionClimbFocus,
    minutes: sessionMinutes,
    includedBlocks,
    gear: state.profile.equipment,
    sessionGearMode,
    sessionEquipment,
    includeBodyweight,
    activeBoardView,
    handstandStage: state.profile.handstandStage,
    sessionVariant,
    effort: sessionEffort,
    difficultyScalePct: sessionDifficultyScalePct,
    fingerWorkout: sessionFingerWorkout,
    climbingGrade: state.profile.climbingGrade,
    bodyweightKg: state.profile.benchmarks.bodyweightKg,
  });
  writeStorage("sessions", state.sessions);
  return ok;
}

const legacySetup = readStorage("setup", {}) || {};
const wasLegacyFingers = legacySetup.plan === "fingers";
let sessionPlanId = planById(wasLegacyFingers ? "climb" : (legacySetup.plan || state.profile.primaryPlan)).id;
let sessionClimbFocus = wasLegacyFingers || legacySetup.climbFocus === "fingers" || state.profile.climbFocus === "fingers"
  ? "fingers"
  : "full";
let sessionMinutes = Number.isInteger(legacySetup.minutes)
  ? Math.max(15, Math.min(90, legacySetup.minutes))
  : state.profile.sessionMinutes;
let sessionVariant =
  sessionVariants.find((v) => v.id === legacySetup.sessionVariant)?.id ??
  "classic";
let sessionEffort =
  effortLevels.find((e) => e.id === legacySetup.effort)?.id ??
  EXPERIENCE_TIERS.find((t) => t.id === state.profile.experience)?.defaultEffort ??
  "standard";
let sessionDifficultyScalePct = Number.isFinite(Number(legacySetup.difficultyScalePct))
  ? clampDifficultyScalePct(legacySetup.difficultyScalePct)
  : legacySetup.effort
    ? effortToDifficultyScalePct(sessionEffort)
    : Number.isFinite(Number(state.profile?.difficultyScalePct)) && state.profile.difficultyScalePct !== 0
      ? clampDifficultyScalePct(state.profile.difficultyScalePct)
      : effortToDifficultyScalePct(sessionEffort);
if (Number.isFinite(Number(legacySetup.difficultyScalePct))) {
  sessionEffort = difficultyScalePctToEffortId(sessionDifficultyScalePct);
} else if (
  !legacySetup.effort &&
  Number.isFinite(Number(state.profile?.difficultyScalePct)) &&
  state.profile.difficultyScalePct !== 0
) {
  sessionEffort = difficultyScalePctToEffortId(sessionDifficultyScalePct);
}

function setDifficultyScalePct(nextPct) {
  const clamped = clampDifficultyScalePct(nextPct);
  sessionDifficultyScalePct = clamped;
  sessionEffort = difficultyScalePctToEffortId(clamped);
  state = {
    ...state,
    profile: {
      ...state.profile,
      difficultyScalePct: clamped,
      updatedAt: Date.now(),
    },
  };
  return clamped;
}

function setEffortAndSyncScale(effortId) {
  const valid = effortLevels.find((e) => e.id === effortId)?.id || "standard";
  sessionEffort = valid;
  const pct = effortToDifficultyScalePct(valid);
  sessionDifficultyScalePct = pct;
  state = {
    ...state,
    profile: {
      ...state.profile,
      difficultyScalePct: pct,
      updatedAt: Date.now(),
    },
  };
  return valid;
}
let sessionFingerWorkout =
  fingerWorkouts.find((f) => f.id === legacySetup.fingerWorkout)?.id ??
  state.profile.fingerWorkout ??
  "a";
let includeBodyweight = legacySetup.includeBodyweight !== false;
let sessionEquipment = Array.isArray(legacySetup.sessionEquipment)
  ? legacySetup.sessionEquipment.filter((id) => equipment.some((eq) => eq.id === id))
  : [...state.profile.equipment];
let sessionGearMode =
  legacySetup.sessionGearMode === "bodyweight" || legacySetup.sessionGearMode === "equipment"
    ? legacySetup.sessionGearMode
    : (sessionEquipment.length ? "equipment" : "bodyweight");

function normalizeIncludedBlocks(arr) {
  if (!Array.isArray(arr) || arr.length !== 3) return [true, true, true];
  const clean = arr.map((v) => Boolean(v));
  return clean.some(Boolean) ? clean : [true, true, true];
}
let includedBlocks = normalizeIncludedBlocks(legacySetup.includedBlocks);

function todayIsoKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getEffectiveMemories() {
  const deleted = Array.isArray(state.deletedMemoryIds) ? state.deletedMemoryIds : [];
  const localMem = Array.isArray(state.coachMemories) ? state.coachMemories : [];
  return filterEffectiveMemories(localMem, deleted);
}

function confirmMemoryCandidate(candidate, editedFact = null) {
  if (!candidate) return;
  const fact = String(editedFact ?? candidate.fact ?? "").trim();
  if (!fact) return;
  const nowIso = new Date().toISOString();
  const entry = {
    id: candidate.id || `fw-mem-${Date.now()}`,
    source: "fieldwork",
    category: candidate.category || "general",
    fact,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const nextMemories = [
    ...(Array.isArray(state.coachMemories) ? state.coachMemories : []).filter((m) => m.id !== entry.id),
    entry,
  ];
  const nextDeleted = (Array.isArray(state.deletedMemoryIds) ? state.deletedMemoryIds : []).filter(
    (id) => id !== entry.id,
  );
  state = { ...state, coachMemories: nextMemories, deletedMemoryIds: nextDeleted };
  pendingMemoryCandidates = pendingMemoryCandidates.filter((c) => c.id !== candidate.id);
  writeStorage("adaptive.v2", state);
  syncBridge?.schedulePush?.();
}

function deleteCoachMemory(memId) {
  if (!memId) return;
  const nextMemories = (Array.isArray(state.coachMemories) ? state.coachMemories : []).filter((m) => m.id !== memId);
  const nextDeleted = [...new Set([...(Array.isArray(state.deletedMemoryIds) ? state.deletedMemoryIds : []), memId])];
  state = { ...state, coachMemories: nextMemories, deletedMemoryIds: nextDeleted };
  writeStorage("adaptive.v2", state);
  syncBridge?.schedulePush?.();
}

let activeOrchestratedDate = null;
let userPickedOrchestratedDate = false;
let coachPanelOpen = false;

function isActiveScheduleEntry(entry) {
  return Boolean(entry && typeof entry === "object" && entry.status !== "cancelled" && entry.isRest !== true);
}

function getTodayOrchestratedRestEntry() {
  const entry = getOrchestratedSessionForDate(state, todayIsoKey());
  if (entry && (entry.status === "cancelled" || entry.isRest === true)) {
    return entry;
  }
  return null;
}

function inferEquipmentIdsForExercises(exerciseIds) {
  if (!Array.isArray(exerciseIds) || exerciseIds.length === 0) return [];
  const owned = Array.isArray(state.profile?.equipment) ? state.profile.equipment : [];
  const needed = new Set();
  for (const exId of exerciseIds) {
    const meta = getExerciseById(exId);
    if (!meta) continue;
    const g = String(meta.gear || "");
    if (g === "Pull-up bar") needed.add("bar");
    else if (g === "Resistance band") needed.add("band");
    else if (g === "Pinch block") needed.add("pinch");
    else if (g === "Weight plates") needed.add("plates");
    else if (g === "Dumbbells") needed.add("dumbbells");
    else if (g === "Kettlebells") needed.add("kettlebells");
    else if (g === "Weighted vest") needed.add("vest");
    else if (g === "Pulley + bar") needed.add("pulley");
    else if (g === "Training bench") needed.add("bench");
    else if (g.startsWith("Plyo box")) needed.add("box");
    else if (g.startsWith("Beastmaker")) {
      needed.add(owned.includes("bm2000") && !owned.includes("bm1000") ? "bm2000" : "bm1000");
    }
  }
  return [...needed];
}

function hasActiveCoachSchedule(targetState = state) {
  const sched = targetState?.orchestratedSchedule;
  if (sched && typeof sched === "object") {
    for (const entry of Object.values(sched)) {
      if (isActiveScheduleEntry(entry) && entry.origin === "coach") return true;
    }
  }
  if (targetState?.orchestratedPlan?.origin === "coach") return true;
  return false;
}

function stampLocalAthleteScheduleEntries(targetState = state) {
  const sched = targetState?.orchestratedSchedule;
  if (!sched || typeof sched !== "object") return sched || {};
  const nowIso = new Date().toISOString();
  const next = {};
  for (const [dateKey, entry] of Object.entries(sched)) {
    if (!entry || typeof entry !== "object") continue;
    next[dateKey] = {
      ...entry,
      origin: "athlete",
      orchestratedBy: "athlete",
      updatedAt: nowIso,
    };
  }
  return next;
}

function getActiveOrchestratedSession() {
  const today = todayIsoKey();
  if (userPickedOrchestratedDate && activeOrchestratedDate) {
    const picked = getOrchestratedSessionForDate(state, activeOrchestratedDate);
    if (isActiveScheduleEntry(picked)) return picked;
  }
  const todaySess = getOrchestratedSessionForDate(state, today);
  if (isActiveScheduleEntry(todaySess)) return todaySess;
  if (activeOrchestratedDate) {
    const picked = getOrchestratedSessionForDate(state, activeOrchestratedDate);
    if (isActiveScheduleEntry(picked)) return picked;
  }
  const sched = state.orchestratedSchedule;
  if (sched && typeof sched === "object") {
    const upcomingDates = Object.keys(sched)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= today && isActiveScheduleEntry(sched[d]))
      .sort();
    if (upcomingDates.length > 0) {
      return sched[upcomingDates[0]] || null;
    }
  }
  return null;
}

function applyOrchestratedSessionToCockpit(planned, { persist = true, userPicked = false } = {}) {
  if (!planned || typeof planned !== "object") return false;
  activeOrchestratedDate = planned.date || todayIsoKey();
  userPickedOrchestratedDate = Boolean(userPicked);
  sessionPlanId = planById(planned.planId === "fingers" ? "climb" : planned.planId).id;
  sessionMinutes = Number.isFinite(Number(planned.minutes))
    ? Math.max(15, Math.min(90, Math.round(Number(planned.minutes))))
    : sessionMinutes;
  if (sessionVariants.some((v) => v.id === planned.variantId)) {
    sessionVariant = planned.variantId;
  }
  if (planned.difficultyScalePct != null && Number.isFinite(Number(planned.difficultyScalePct))) {
    setDifficultyScalePct(planned.difficultyScalePct);
  } else if (planned.effortId && effortLevels.some((e) => e.id === planned.effortId)) {
    setEffortAndSyncScale(planned.effortId);
  }
  if (planned.suppressFingerboard) {
    sessionClimbFocus = "full";
  } else if (planned.climbFocus === "fingers" || planned.climbFocus === "full") {
    sessionClimbFocus = planned.climbFocus;
  }
  if (planned.gearMode === "bodyweight") {
    sessionGearMode = "bodyweight";
    sessionEquipment = [];
  } else if (planned.gearMode === "equipment" && Array.isArray(planned.equipmentIds)) {
    const ownedSet = new Set(Array.isArray(state.profile?.equipment) ? state.profile.equipment : []);
    const catalogSet = new Set(equipment.map((e) => e.id));
    const filtered = planned.equipmentIds.filter(
      (id) => catalogSet.has(id) && (ownedSet.size === 0 || ownedSet.has(id)),
    );
    if (filtered.length > 0) {
      sessionGearMode = "equipment";
      sessionEquipment = filtered;
    } else {
      sessionGearMode = "bodyweight";
      sessionEquipment = [];
    }
  } else if (Array.isArray(planned.exerciseIds) && planned.exerciseIds.length > 0) {
    const neededGear = inferEquipmentIdsForExercises(planned.exerciseIds);
    if (neededGear.length > 0) {
      const baseGear = sessionEquipment.length > 0
        ? sessionEquipment
        : (Array.isArray(state.profile?.equipment) ? state.profile.equipment : []);
      sessionGearMode = "equipment";
      sessionEquipment = [...new Set([...baseGear, ...neededGear])];
    }
  }
  if (planned.origin === "coach") {
    includedBlocks = [true, true, true];
  }
  manualSwaps = {};
  coachStationOverrides = {};
  coachAddedExercises = [];
  activeStationIdx = -1;
  inspectedHoldKey = null;
  const draft = loadPlayerDraft();
  if (draft && Number(draft.loggedCount || 0) === 0) {
    clearPlayerDraft();
  }
  if (persist) persistState();
  return true;
}

function applyOrchestratedTodayIfAvailable() {
  const planned = getActiveOrchestratedSession();
  if (!planned) return false;
  return applyOrchestratedSessionToCockpit(planned, { persist: false });
}

function renderBlockSelectorStrip(compact = false) {
  const isWarmupOnly = includedBlocks[0] && !includedBlocks[1] && !includedBlocks[2];
  const isFull = includedBlocks[0] && includedBlocks[1] && includedBlocks[2];
  return `<div class="block-toggle-strip ${compact ? "compact" : ""}" role="group" aria-label="Session blocks">
    <span class="micro">Blocks</span>
    ${blockShort
      .map(
        (label, idx) =>
          `<button type="button" class="hw-pill subtle ${includedBlocks[idx] ? "on" : ""}" aria-pressed="${includedBlocks[idx]}" data-toggle-block="${idx}">${escapeHtml(label)}</button>`,
      )
      .join("")}
    <span class="strip-divider" aria-hidden="true"></span>
    <button type="button" class="hw-pill subtle ${isWarmupOnly ? "on" : ""}" aria-pressed="${isWarmupOnly}" data-block-preset="warmup-only">Warm-up only</button>
    <button type="button" class="hw-pill subtle ${isFull ? "on" : ""}" aria-pressed="${isFull}" data-block-preset="full">Full</button>
  </div>`;
}

function getEffectiveSessionGear() {
  return sessionGearMode === "bodyweight" ? [] : sessionEquipment;
}
let activeBoardView =
  legacySetup.activeBoardView === "2000"
    ? "2000"
    : legacySetup.activeBoardView === "1000"
      ? "1000"
      : null;

function clampCheckinScore(val, min, max, fallback) {
  if (val == null || val === "") return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

function loadCheckin() {
  const saved = readStorage("checkin", null);
  if (saved && typeof saved === "object" && !Array.isArray(saved)) {
    const soreness = {};
    if (saved.soreness && typeof saved.soreness === "object" && !Array.isArray(saved.soreness)) {
      for (const z of BODY_ZONES) {
        const rawVal = saved.soreness[z.id];
        if (rawVal == null || rawVal === "") continue;
        const raw = Number(rawVal);
        const lvl = Number.isFinite(raw) ? Math.max(0, Math.min(3, Math.round(raw))) : 0;
        if (lvl > 0) soreness[z.id] = lvl;
      }
    }
    return {
      sleep: clampCheckinScore(saved.sleep, 1, 5, DEFAULT_CHECKIN.sleep),
      energy: clampCheckinScore(saved.energy, 1, 5, DEFAULT_CHECKIN.energy),
      motivation: clampCheckinScore(saved.motivation, 1, 5, DEFAULT_CHECKIN.motivation),
      soreness,
    };
  }
  return { ...DEFAULT_CHECKIN, soreness: {} };
}

let checkIn = loadCheckin();

let manualSwaps = {};
let selectedWeek = resolveMesocycleCurrentWeek(state.mesocycle, Date.now());

function syncMesocycleWeekIfNeeded({ persist = false } = {}) {
  if (!state?.mesocycle) return;
  const resolved = resolveMesocycleCurrentWeek(state.mesocycle, Date.now());
  if (state.mesocycle.currentWeek !== resolved) {
    const wasViewingActive = selectedWeek === state.mesocycle.currentWeek;
    state = {
      ...state,
      mesocycle: { ...state.mesocycle, currentWeek: resolved },
    };
    if (wasViewingActive) {
      selectedWeek = resolved;
    }
    if (persist) {
      persistState();
    }
  }
}
let activeStationIdx = -1; // -1 = auto-select first Main Block exercise
let inspectedHoldKey = null;
let readinessDrawerOpen = false;
let libraryPlan = "all";
let libraryBlock = "all";
let libraryMuscle = "all";
let libraryMuscles = [];
let libraryMuscleRole = "all"; // "all" | "primary"
let libraryTier = "all";
let libraryDifficulty = "all";
let libraryStimulus = "all";
let query = "";
let shownExercises = [];
let currentAdaptive = null;
let currentStations = [];
let customizeDrawerOpen = false;
let customizeDirty = false;
let quickstartDismissed = readStorage("quickstartDismissed", false) === true;

const DEEPSEEK_KEY_STORAGE = "fieldwork.deepseekApiKey";
const GEMINI_KEY_STORAGE = "fieldwork.geminiApiKey";

function readLocalSecretKey(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return "";
    const trimmed = raw.trim();
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      try {
        return String(JSON.parse(trimmed) || "").trim();
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  } catch {
    return "";
  }
}

function writeLocalSecretKey(storageKey, value) {
  try {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed) {
      localStorage.setItem(storageKey, trimmed);
    } else {
      localStorage.removeItem(storageKey);
    }
  } catch {
    // ignore
  }
}

function stripSecretsFromCoachSettings(settingsInput) {
  const norm = normalizeCoachSettings(settingsInput);
  const { apiKey: _a, deepseekApiKey: _d, geminiApiKey: _g, ...safe } = norm;
  return safe;
}

function loadCoachSettingsWithKeys() {
  const rawStored = readStorage("coach.settings", {});
  let dsKey = readLocalSecretKey(DEEPSEEK_KEY_STORAGE);
  let gmKey = readLocalSecretKey(GEMINI_KEY_STORAGE);
  const legacyNorm = normalizeCoachSettings(rawStored);
  if (!dsKey && legacyNorm.deepseekApiKey) {
    dsKey = legacyNorm.deepseekApiKey;
    writeLocalSecretKey(DEEPSEEK_KEY_STORAGE, dsKey);
  }
  if (!gmKey && legacyNorm.geminiApiKey) {
    gmKey = legacyNorm.geminiApiKey;
    writeLocalSecretKey(GEMINI_KEY_STORAGE, gmKey);
  }
  if (rawStored && (rawStored.apiKey || rawStored.deepseekApiKey || rawStored.geminiApiKey)) {
    writeStorage("coach.settings", stripSecretsFromCoachSettings(legacyNorm));
  }
  return normalizeCoachSettings({
    ...legacyNorm,
    deepseekApiKey: dsKey,
    geminiApiKey: gmKey,
  });
}

function persistCoachSettingsAndKeys(nextSettings) {
  const norm = normalizeCoachSettings(nextSettings);
  writeLocalSecretKey(DEEPSEEK_KEY_STORAGE, norm.deepseekApiKey);
  writeLocalSecretKey(GEMINI_KEY_STORAGE, norm.geminiApiKey);
  writeStorage("coach.settings", norm);
  return norm;
}

// AI Coach state
let coachSettings = loadCoachSettingsWithKeys();
let pendingMemoryCandidates = [];
let coachHistory = Array.isArray(readStorage("coach.history", []))
  ? readStorage("coach.history", []).slice(-16)
  : [];
let coachBusy = false;
let coachLastMeta = {
  changes: [],
  skillsUsed: [],
  trace: null,
  fallbackReason: null,
};
let coachStationOverrides = {};
let coachAddedExercises = [];
let progressTimeframe = "30d";
let showAllPrs = false;
const PR_WALL_PREVIEW_COUNT = 8;
let progressDigest = null;
let progressDigestBusy = false;
let playerCoachOpen = false;
let playerCoachBusy = false;
let playerCoachReply = "";

// Theme & Sound (light-first studio default)
const savedTheme = readStorage("theme", null);
let theme = savedTheme === "dark" ? "dark" : "light";
let soundEnabled = readStorage("sound", true) !== false;
let keepAwakeEnabled = readStorage("keepAwake", true) !== false;
let wakeLockSentinel = null;
let wakeLockPending = null;
let wakeLockState = "idle"; // "idle" | "active" | "unsupported" | "denied"

function applyTheme(next, { persist = true } = {}) {
  theme = next === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#070a09" : "#f6f6f2");
  const btn = $('button[data-action="toggle-theme"]');
  if (btn) {
    btn.innerHTML = icon(theme === "dark" ? "sun" : "moon", 17);
    btn.setAttribute(
      "aria-label",
      theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
    );
  }
  if (persist) writeStorage("theme", theme);
}

// Web Audio API countdown, pre-loaded spoken voice cues & completion chimes
let audioCtx = null;
const VOICE_CUE_FILES = {
  "swap-sides": "assets/audio/swap-sides.mp3",
  "5": "assets/audio/5.mp3",
  "4": "assets/audio/4.mp3",
  "3": "assets/audio/3.mp3",
  "2": "assets/audio/2.mp3",
  "1": "assets/audio/1.mp3",
};
const voiceCueRawBytes = new Map();
const voiceCueBuffers = new Map();
let voiceCuePreloadStarted = false;

function decodeVoiceCue(key, rawBuf) {
  if (!audioCtx || typeof audioCtx.decodeAudioData !== "function" || voiceCueBuffers.has(key)) return;
  try {
    const copy = rawBuf.slice(0);
    const p = audioCtx.decodeAudioData(
      copy,
      (decoded) => {
        if (decoded) voiceCueBuffers.set(key, decoded);
      },
      () => {},
    );
    if (p && typeof p.then === "function") {
      p.then((decoded) => {
        if (decoded) voiceCueBuffers.set(key, decoded);
      }).catch(() => {});
    }
  } catch {
    // Ignore decode failures in restricted/mock environments
  }
}

function preloadVoiceCues() {
  if (voiceCuePreloadStarted || typeof fetch !== "function") return;
  voiceCuePreloadStarted = true;
  for (const [key, url] of Object.entries(VOICE_CUE_FILES)) {
    try {
      const req = fetch(url);
      if (req && typeof req.then === "function") {
        req
          .then((res) => (res && res.ok && typeof res.arrayBuffer === "function" ? res.arrayBuffer() : null))
          .then((buf) => {
            if (!buf) return;
            voiceCueRawBytes.set(key, buf);
            if (audioCtx) decodeVoiceCue(key, buf);
          })
          .catch(() => {});
      }
    } catch {
      // Ignore fetch errors in offline/mock environments
    }
  }
}

function warmAudioEngine() {
  preloadVoiceCues();
  if (!soundEnabled) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume();
    if (typeof audioCtx.decodeAudioData === "function") {
      for (const [key, rawBuf] of voiceCueRawBytes.entries()) {
        if (!voiceCueBuffers.has(key)) decodeVoiceCue(key, rawBuf);
      }
    }
  } catch {
    // Ignore audio context errors on restricted devices
  }
}

function playVoiceCue(key, fallbackChime = null) {
  if (!soundEnabled) return false;
  warmAudioEngine();
  const decoded = voiceCueBuffers.get(String(key));
  if (decoded && audioCtx && typeof audioCtx.createBufferSource === "function") {
    try {
      if (audioCtx.state === "suspended") audioCtx.resume();
      const src = audioCtx.createBufferSource();
      const gain = audioCtx.createGain();
      src.buffer = decoded;
      gain.gain.setValueAtTime(0.95, audioCtx.currentTime);
      src.connect(gain);
      gain.connect(audioCtx.destination);
      src.start(0);
      return true;
    } catch {
      // Fall through to chime fallback
    }
  }
  if (fallbackChime) playChime(fallbackChime);
  return false;
}

preloadVoiceCues();

function playTone(freq = 660, dur = 0.14, delay = 0, gainPeak = 0.1) {
  if (!soundEnabled) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0008, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  } catch {
    // Ignore audio context errors on restricted devices
  }
}

function playChime(kind = "complete") {
  if (kind === "tick") {
    playTone(520, 0.09, 0, 0.07);
  } else if (kind === "go") {
    playTone(880, 0.22, 0, 0.12);
  } else if (kind === "switch") {
    playTone(740, 0.14, 0, 0.1);
    playTone(740, 0.14, 0.16, 0.1);
  } else if (kind === "rest") {
    playTone(523.25, 0.18, 0, 0.1);
    playTone(659.25, 0.22, 0.12, 0.1);
  } else {
    playTone(587.33, 0.18, 0, 0.1);
    playTone(880, 0.24, 0.12, 0.11);
  }
}

window.addEventListener("storage", (event) => {
  if (
    event.key === "fieldwork.adaptive.v2" ||
    event.key === "fieldwork.sessions" ||
    event.key === null
  ) {
    state = loadInitialState();
    render();
  }
});

// ============================================================================
// Formatting, Routing & 3D WebGL Lifecycle
// ============================================================================

const fmtDate = (date, opts) => {
  if (date == null || date === "") return "—";
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat(undefined, opts).format(d);
};

const fmtClock = (s) => {
  const sec = Math.max(0, Math.floor(s));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};

const fmtDuration = (s) => {
  const sec = Math.max(0, Math.round(s));
  if (sec % 60) {
    return `${Math.floor(sec / 60) ? `${Math.floor(sec / 60)}m ` : ""}${sec % 60}s`;
  }
  return `${sec / 60} min`;
};

function currentRoute() {
  const raw = (typeof location !== "undefined" ? location.hash : "").slice(1).toLowerCase();
  if (raw === "planner" || raw === "today" || !raw) return "today";
  if (raw === "dashboard" || raw === "progress") return "progress";
  if (raw === "program") return "program";
  if (raw === "library") return "library";
  return "today";
}

let disposeStage3D;
let disposePlayer3D;
let disposeViewer3D;

function clearStage3D() {
  disposeStage3D?.();
  disposeStage3D = undefined;
}
function clearPlayer3D() {
  disposePlayer3D?.();
  disposePlayer3D = undefined;
}
function clearViewer3D() {
  disposeViewer3D?.();
  disposeViewer3D = undefined;
}

function mount3DInto(container, exerciseId, slot = "stage", opts = {}) {
  if (!container || !exerciseId) return;
  if (slot === "stage") clearStage3D();
  else if (slot === "player") clearPlayer3D();
  else clearViewer3D();

  const disposer = mountDemo3D(container, exerciseId, {
    difficultyScalePct: sessionDifficultyScalePct,
    targetRpe: opts?.targetRpe ?? null,
    sex: state.profile?.anatomySex || "male",
  });

  container.querySelector(".vitruvian-muscle-hud")?.remove();
  const hud = document.createElement("div");
  hud.className = "vitruvian-muscle-hud";
  hud.dataset.vitruvianExercise = exerciseId;
  hud.dataset.slot = slot;
  hud.innerHTML = renderVitruvianMuscleOverlaySVG(exerciseId, {
    sex: state.profile?.anatomySex || "male",
    difficultyScalePct: sessionDifficultyScalePct,
    targetRpe: opts?.targetRpe ?? null,
    compact: slot === "player",
  });
  container.append(hud);

  let wrappedDisposer = disposer
    ? disposer
    : () => {
        hud.remove();
      };
  if (disposer) {
    const hint = document.createElement("small");
    hint.className = "orbit-hint";
    hint.textContent = "Drag to orbit · Arrow keys · Pause";
    container.querySelector(".demo3d-controls")?.before(hint);
    const onContextLost = () => {
      if (!hud.isConnected) container.append(hud);
      if (slot === "stage") disposeStage3D = undefined;
      else if (slot === "player") disposePlayer3D = undefined;
      else {
        disposeViewer3D = undefined;
        const meta = viewerDialog?.querySelector(".movement-meta");
        if (
          meta &&
          !meta.querySelector('[data-action="motion"]') &&
          !matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "textlink";
          btn.dataset.action = "motion";
          btn.textContent = "Pause animation";
          meta.append(btn);
        }
      }
    };
    container.addEventListener?.("demo3d-contextlost", onContextLost, { once: true });
    wrappedDisposer = () => {
      container.removeEventListener?.("demo3d-contextlost", onContextLost);
      hud.remove();
      disposer();
    };
  }
  if (slot === "stage") disposeStage3D = wrappedDisposer;
  else if (slot === "player") disposePlayer3D = wrappedDisposer;
  else disposeViewer3D = wrappedDisposer;
}

const ALTERNATING_EXERCISE_IDS = new Set([
  "alternate-leg-bound",
  "skater-bound",
  "jump-lunge",
  "bicycle-crunch",
  "alternating-one-arm-hang",
  "plate-halo",
  "scorpions",
  "table-twist",
  "slow-mountain-climber",
  "skater-step",
  "step-jack",
  "shadow-boxing",
  "standing-cross-crunch",
  "mountain-climber-sprint",
  "squat-reverse-lunge",
]);

function resolveExerciseDoseMode(ex, exSpec = null) {
  const noteText = String(exSpec?.notes ?? ex?.coachNote ?? "");
  const isAlternatingMove = Boolean(
    exSpec?.alternating ||
      ex?.alternating ||
      ALTERNATING_EXERCISE_IDS.has(ex?.id) ||
      /\balternat(?:e|ing)\b/i.test(String(ex?.name || "")),
  );
  const noteSaysAlternating = /\balternat(?:e|ing)\b/i.test(noteText);
  const explicitPerSide =
    typeof exSpec?.perSide === "boolean"
      ? exSpec.perSide
      : typeof exSpec?.bothSides === "boolean"
        ? exSpec.bothSides
        : null;
  if (explicitPerSide === true) return "perSide";
  if (explicitPerSide === false) {
    return isAlternatingMove || noteSaysAlternating ? "alternating" : "bilateral";
  }

  const noteSaysTotal = /\btotal\b/i.test(noteText);
  const noteSaysPerSide = /\b(?:per|each)\s+(?:side|arm|leg|hand)\b|\/\s*side\b/i.test(noteText);
  if (noteSaysTotal && noteSaysPerSide) {
    const repsVal = exSpec?.reps ?? ex?.targetReps;
    const repsPerSidePattern =
      repsVal != null
        ? new RegExp(`\\b${repsVal}\\s*(?:reps?\\s*)?(?:(?:per|each)\\s+(?:side|arm|leg|hand)|/\\s*side)\\b`, "i")
        : /\b(?:per|each)\s+(?:side|arm|leg|hand)\b|\/\s*side\b/i;
    if (repsPerSidePattern.test(noteText)) return "perSide";
  }
  if (noteSaysTotal) {
    return isAlternatingMove || noteSaysAlternating ? "alternating" : "bilateral";
  }
  if (noteSaysPerSide) return "perSide";
  if (isAlternatingMove || noteSaysAlternating) return "alternating";
  if (ex?.bothSides || ex?.perSide || ex?.intervals?.perSide) return "perSide";
  return "bilateral";
}

function getAdaptiveSession() {
  const effectiveGear = getEffectiveSessionGear();
  const base = buildAdaptiveSession({
    profile: state.profile,
    mesocycle: state.mesocycle,
    checkIn,
    history: state.sessions,
    exerciseState: state.exerciseState,
    planId: sessionPlanId,
    climbFocus: sessionClimbFocus,
    minutes: sessionMinutes,
    variantId: sessionVariant,
    effortId: sessionEffort,
    difficultyScalePct: sessionDifficultyScalePct,
    fingerWorkoutId: sessionFingerWorkout,
    climbingGrade: state.profile.climbingGrade,
    sessionEquipment: effectiveGear,
    manualSwaps,
    crossAppContext: syncBridge?.getCachedCrossApp?.() || null,
  });
  let session = base;
  const activeOrch = getActiveOrchestratedSession();
  const orchPlan = activeOrch?.planId === "fingers" ? "climb" : activeOrch?.planId;
  const orchFocus = activeOrch?.climbFocus || "full";
  const orchMatchesCockpit =
    activeOrch &&
    orchPlan === sessionPlanId &&
    (orchPlan !== "climb" || orchFocus === sessionClimbFocus);
  const coachBlocks = orchMatchesCockpit ? normalizeCoachScheduleBlocks(activeOrch) : [];
  const hasCoachBlocks =
    coachBlocks.length > 0 &&
    Object.keys(manualSwaps).length === 0 &&
    Object.keys(coachStationOverrides).length === 0;
  const canAnchorOrch =
    !hasCoachBlocks &&
    orchMatchesCockpit &&
    Array.isArray(activeOrch.exerciseIds) &&
    activeOrch.exerciseIds.length > 0 &&
    Object.keys(manualSwaps).length === 0 &&
    Object.keys(coachStationOverrides).length === 0;
  const hydrateCoachEx = (exSpec, roundsCount, slotSeconds, boardName, bw, inventory) => {
    const meta = getExerciseById(exSpec.exerciseId) || {
      id: exSpec.exerciseId,
      name: exSpec.name || exSpec.exerciseId,
      gear: "Bodyweight",
      unit: exSpec.holdSec != null ? "seconds" : "reps",
      cue: exSpec.notes || "",
    };
    const rx = getExercisePrescription(
      meta.id,
      slotSeconds,
      boardName,
      state.profile.climbingGrade,
      bw,
    );
    let hydrated = {
      ...meta,
      ...(rx || {}),
      ...(exSpec.name ? { name: exSpec.name } : {}),
    };
    if (activeOrch.targetRpe != null && hydrated.targetRpe == null) {
      hydrated.targetRpe = activeOrch.targetRpe;
    }
    const setsCount = roundsCount || exSpec.sets || hydrated.targetSets || 1;
    hydrated.targetSets = setsCount;
    if (exSpec.reps != null) hydrated.targetReps = exSpec.reps;
    if (exSpec.holdSec != null) hydrated.targetHoldSec = exSpec.holdSec;
    if (exSpec.restSec != null) hydrated.restSec = exSpec.restSec;
    if (exSpec.rirTarget != null) hydrated.targetRir = exSpec.rirTarget;
    if (exSpec.loadKg != null) {
      hydrated.loadKg = exSpec.loadKg;
      hydrated.recommendedLoadKg = exSpec.loadKg;
      hydrated.targetLoadKg = exSpec.loadKg;
    }
    const doseMode = resolveExerciseDoseMode(hydrated, exSpec);
    const perSide = doseMode === "perSide";
    const alternating = doseMode === "alternating";
    hydrated.doseMode = doseMode;
    hydrated.bothSides = perSide;
    hydrated.perSide = perSide;
    hydrated.alternating = alternating;
    const volParts = [];
    if (exSpec.reps != null) {
      volParts.push(
        perSide
          ? `${setsCount}×${exSpec.reps} / side`
          : alternating
            ? `${setsCount}×${exSpec.reps} total · alternating`
            : `${setsCount}×${exSpec.reps} reps`,
      );
    } else if (exSpec.holdSec != null) {
      volParts.push(
        perSide
          ? `${setsCount}×${exSpec.holdSec} s / side`
          : alternating
            ? `${setsCount}×${exSpec.holdSec}s · alternating`
            : `${setsCount}×${exSpec.holdSec}s`,
      );
    } else if (setsCount > 0) {
      volParts.push(`${setsCount} sets`);
    }
    let customDose = volParts.join(" ");
    if (exSpec.loadKg != null) {
      const loadStr = exSpec.loadKg > 0 ? `+${exSpec.loadKg} kg` : `${exSpec.loadKg} kg`;
      customDose = customDose ? `${customDose} @ ${loadStr}` : loadStr;
    }
    if (exSpec.rirTarget != null) {
      customDose = customDose ? `${customDose} · RIR ${exSpec.rirTarget}` : `RIR ${exSpec.rirTarget}`;
    }
    if (customDose) {
      hydrated.dose = customDose;
    }
    if (hydrated.intervals && typeof hydrated.intervals === "object") {
      hydrated.intervals = {
        ...hydrated.intervals,
        sets: setsCount,
        perSide,
        ...(exSpec.holdSec != null ? { workSec: exSpec.holdSec } : {}),
      };
    }
    if (exSpec.notes) {
      hydrated.coachNote = exSpec.notes;
      hydrated.cue = hydrated.cue && !hydrated.cue.includes(exSpec.notes)
        ? `${hydrated.cue} · Coach: ${exSpec.notes}`
        : (hydrated.cue || exSpec.notes);
    }
    if (typeof decorateExerciseWithLoad === "function" && hydrated.loadEquipment) {
      const opts = {
        singlePlate: Boolean(hydrated.loadSinglePlate),
        pair: Boolean(hydrated.loadPair),
      };
      const availableLoads = typeof getAvailableLoads === "function"
        ? getAvailableLoads(hydrated.loadEquipment, inventory, opts)
        : [];
      hydrated = decorateExerciseWithLoad(
        hydrated,
        hydrated.loadEquipment,
        hydrated.loadKg ?? hydrated.recommendedLoadKg ?? null,
        availableLoads,
        opts,
        hydrated.loadEquipment === "vest",
      ) || hydrated;
    }
    return hydrated;
  };

  if (hasCoachBlocks) {
    const boardName =
      effectiveGear.includes("bm2000") && !effectiveGear.includes("bm1000")
        ? "Beastmaker 2000"
        : "Beastmaker 1000";
    const bw = state.profile.benchmarks?.bodyweightKg || 70;
    const totalExCount = Math.max(1, coachBlocks.reduce((s, b) => s + b.exercises.length, 0));
    const slotSeconds = Math.max(120, Math.round((sessionMinutes * 50) / totalExCount));
    const inventory = normalizeInventory(state.profile?.inventory || DEFAULT_EQUIPMENT_INVENTORY);
    const nextBlocks = coachBlocks.map((b) => {
      const hydratedExercises = b.exercises.map((exSpec) =>
        hydrateCoachEx(exSpec, b.rounds, slotSeconds, boardName, bw, inventory),
      );
      const estSeconds = Math.max(
        60,
        hydratedExercises.reduce((sum, ex) => sum + ((ex.targetHoldSec || 35) + (ex.restSec || 60)), 0) * b.rounds +
          (b.restSecBetweenRounds || 0) * Math.max(0, b.rounds - 1),
      );
      return {
        id: b.id,
        name: b.name,
        rounds: b.rounds,
        restSecBetweenRounds: b.restSecBetweenRounds ?? null,
        isCoachBlock: true,
        seconds: estSeconds,
        exercises: hydratedExercises,
      };
    });
    session = { ...session, blocks: nextBlocks };
  } else if (canAnchorOrch && Array.isArray(session.blocks) && session.blocks[1]) {
    const warmAnchored = [];
    const mainAnchored = [];
    const coolAnchored = [];
    const seenIds = new Set();
    const boardName =
      effectiveGear.includes("bm2000") && !effectiveGear.includes("bm1000")
        ? "Beastmaker 2000"
        : "Beastmaker 1000";
    const bw = state.profile.benchmarks?.bodyweightKg || 70;
    const slotSeconds = Math.max(
      120,
      Math.round((session.blocks[1].seconds || sessionMinutes * 45) / Math.max(1, activeOrch.exerciseIds.length)),
    );
    const rxById = new Map();
    if (Array.isArray(activeOrch.exercisePrescriptions)) {
      for (const item of activeOrch.exercisePrescriptions) {
        if (item && typeof item.exerciseId === "string" && !rxById.has(item.exerciseId)) {
          rxById.set(item.exerciseId, item);
        }
      }
    }
    const inventory = normalizeInventory(state.profile?.inventory || DEFAULT_EQUIPMENT_INVENTORY);
    for (const exId of activeOrch.exerciseIds) {
      if (!exId || seenIds.has(exId)) continue;
      const meta = getExerciseById(exId);
      if (!meta) continue;
      seenIds.add(meta.id);
      const rx = getExercisePrescription(
        meta.id,
        slotSeconds,
        boardName,
        state.profile.climbingGrade,
        bw,
      );
      let hydrated = { ...meta, ...(rx || {}) };
      if (activeOrch.targetRpe != null && hydrated.targetRpe == null) {
        hydrated.targetRpe = activeOrch.targetRpe;
      }
      const rxOverride = rxById.get(meta.id);
      if (rxOverride) {
        const doseMode = resolveExerciseDoseMode(hydrated, rxOverride);
        const perSide = doseMode === "perSide";
        const alternating = doseMode === "alternating";
        hydrated.doseMode = doseMode;
        hydrated.bothSides = perSide;
        hydrated.perSide = perSide;
        hydrated.alternating = alternating;
        const volParts = [];
        if (rxOverride.sets != null && rxOverride.reps != null) {
          volParts.push(
            perSide
              ? `${rxOverride.sets}×${rxOverride.reps} / side`
              : alternating
                ? `${rxOverride.sets}×${rxOverride.reps} total · alternating`
                : `${rxOverride.sets}×${rxOverride.reps}`,
          );
        } else if (rxOverride.sets != null && rxOverride.holdSec != null) {
          volParts.push(
            perSide
              ? `${rxOverride.sets}×${rxOverride.holdSec} s / side`
              : alternating
                ? `${rxOverride.sets}×${rxOverride.holdSec}s · alternating`
                : `${rxOverride.sets}×${rxOverride.holdSec}s`,
          );
        } else if (rxOverride.sets != null) {
          volParts.push(`${rxOverride.sets} sets`);
        } else if (rxOverride.reps != null) {
          volParts.push(
            perSide
              ? `${rxOverride.reps} / side`
              : alternating
                ? `${rxOverride.reps} total · alternating`
                : `${rxOverride.reps} reps`,
          );
        } else if (rxOverride.holdSec != null) {
          volParts.push(
            perSide
              ? `${rxOverride.holdSec} s / side`
              : alternating
                ? `${rxOverride.holdSec}s · alternating`
                : `${rxOverride.holdSec}s`,
          );
        }
        let customDose = volParts.join(" ");
        if (rxOverride.loadKg != null) {
          hydrated.loadKg = rxOverride.loadKg;
          hydrated.recommendedLoadKg = rxOverride.loadKg;
          const loadStr = rxOverride.loadKg > 0 ? `+${rxOverride.loadKg} kg` : `${rxOverride.loadKg} kg`;
          customDose = customDose ? `${customDose} @ ${loadStr}` : loadStr;
        }
        if (rxOverride.rirTarget != null) {
          hydrated.targetRir = rxOverride.rirTarget;
          customDose = customDose ? `${customDose} · RIR ${rxOverride.rirTarget}` : `RIR ${rxOverride.rirTarget}`;
        }
        if (customDose) {
          hydrated.dose = customDose;
        }
        if (hydrated.intervals && typeof hydrated.intervals === "object") {
          hydrated.intervals = {
            ...hydrated.intervals,
            perSide,
            ...(rxOverride.sets != null ? { sets: rxOverride.sets } : {}),
            ...(rxOverride.holdSec != null ? { workSec: rxOverride.holdSec } : {}),
          };
        }
        if (rxOverride.notes) {
          hydrated.coachNote = rxOverride.notes;
          hydrated.cue = hydrated.cue && !hydrated.cue.includes(rxOverride.notes)
            ? `${hydrated.cue} · Coach: ${rxOverride.notes}`
            : (hydrated.cue || rxOverride.notes);
        }
      }
      if (typeof decorateExerciseWithLoad === "function" && hydrated.loadEquipment) {
        const opts = {
          singlePlate: Boolean(hydrated.loadSinglePlate),
          pair: Boolean(hydrated.loadPair),
        };
        const availableLoads = typeof getAvailableLoads === "function"
          ? getAvailableLoads(hydrated.loadEquipment, inventory, opts)
          : [];
        hydrated = decorateExerciseWithLoad(
          hydrated,
          hydrated.loadEquipment,
          hydrated.loadKg ?? hydrated.recommendedLoadKg ?? null,
          availableLoads,
          opts,
          hydrated.loadEquipment === "vest",
        ) || hydrated;
      }
      const blkLabel = String(rxOverride?.blockName || "").trim();
      if (/warm|prep|mobil/i.test(blkLabel)) {
        warmAnchored.push(hydrated);
      } else if (/cool|stretch|down|recover/i.test(blkLabel)) {
        coolAnchored.push(hydrated);
      } else {
        mainAnchored.push(hydrated);
      }
    }
    const nextBlocks = session.blocks.map((b, idx) => {
      if (idx === 0 && warmAnchored.length > 0) return { ...b, exercises: warmAnchored };
      if (idx === 1 && mainAnchored.length > 0) return { ...b, exercises: mainAnchored };
      if (idx === 2 && coolAnchored.length > 0) return { ...b, exercises: coolAnchored };
      return b;
    });
    session = { ...session, blocks: nextBlocks };
  }
  if (orchMatchesCockpit) {
    session = {
      ...session,
      orchestratedSession: activeOrch,
      planName: activeOrch.title || session.planName,
    };
  }
  let hasCoachExtras = false;
  if (coachAddedExercises.length > 0) {
    const activeGearSet = new Set(effectiveGear);
    const nextBlocks = session.blocks.map((b, bIdx) => {
      const extras = coachAddedExercises
        .filter((item) => item.blockIdx === bIdx)
        .map((item) => item.exercise)
        .filter(
          (ex) =>
            hasEquipmentFor(ex.id, effectiveGear) &&
            isExerciseCompatibleWithGear(ex, activeGearSet),
        )
        .filter((ex) => !(b.exercises || []).some((e) => e.id === ex.id));
      if (extras.length) hasCoachExtras = true;
      return extras.length ? { ...b, exercises: [...(b.exercises || []), ...extras] } : b;
    });
    session = { ...session, blocks: nextBlocks };
  }
  if (Object.keys(coachStationOverrides).length > 0 || hasCoachExtras) {
    const validated = validateAndRepairTailoring({
      session,
      stationOverrides: coachStationOverrides,
      state,
      sessionGear: effectiveGear,
      checkIn,
    });
    currentAdaptive = validated.session;
  } else {
    currentAdaptive = session;
  }
  return currentAdaptive;
}

function flattenStations(session, blocksMask = includedBlocks) {
  const out = [];
  session.blocks.forEach((b, blockIdx) => {
    if (Array.isArray(blocksMask) && blocksMask[blockIdx] === false) return;
    const seenSuperset = new Set();
    for (const ex of b.exercises) {
      if (ex.superset && ex.round > 1) continue;
      if (ex.superset) {
        const sk = `${blockIdx}:${ex.superset}:${ex.id}`;
        if (seenSuperset.has(sk)) continue;
        seenSuperset.add(sk);
      }
      out.push({
        ...ex,
        blockIdx,
        blockName: b.isCoachBlock ? (b.name || blockLabels[blockIdx] || "Block") : blockLabels[blockIdx],
        blockShort: b.isCoachBlock ? (b.name || "Block").slice(0, 10) : blockShort[blockIdx],
        ...(b.isCoachBlock ? { isCoachBlock: true, rounds: b.rounds, restSecBetweenRounds: b.restSecBetweenRounds ?? null } : {}),
      });
    }
  });
  return out;
}

function updateHeaderTelemetry(session) {
  const phaseEl = $("#header-phase");
  if (phaseEl && session) {
    phaseEl.dataset.phase = session.phase.id;
    const label = $(".pill-label", phaseEl);
    if (label) label.textContent = `W${session.weekNumber} · ${session.phase.name}`;
  }
  const readyEl = $("#header-readiness");
  if (readyEl && session) {
    readyEl.dataset.band = session.readiness.band;
    const score = $(".pill-score", readyEl);
    if (score) score.textContent = String(session.readiness.score);
    readyEl.setAttribute(
      "aria-label",
      `Readiness score ${session.readiness.score} out of 100 (${session.readiness.label})`,
    );
  }
  const coachPill = $("#header-coach-status");
  if (coachPill) {
    const connected = Boolean(coachSettings.apiKey);
    coachPill.dataset.connected = connected ? "true" : "false";
    const lbl = $(".pill-label", coachPill);
    if (lbl) {
      lbl.textContent = connected ? `AI · ${getModelDisplayLabel(coachSettings)}` : "Connect AI";
    }
  }
  if (main && session) {
    main.dataset.readinessBand = session.readiness.band;
  }
}

async function handleCoachMessage(text, surface = "home", { explicitConfig = null } = {}) {
  const msg = String(text || "").trim();
  if (!msg || coachBusy) return;
  coachBusy = true;
  if (surface === "home") {
    coachHistory = [...coachHistory, { role: "user", content: msg }].slice(-16);
    writeStorage("coach.history", coachHistory);
    render();
  }

  try {
    const curSession = getAdaptiveSession();
    const res = await runCoachTurn({
      userMessage: msg,
      surface,
      history: coachHistory,
      settings: coachSettings,
      explicitConfig,
      runtimeCtx: {
        state,
        checkIn,
        sessionConfig: {
          planId: sessionPlanId,
          climbFocus: sessionClimbFocus,
          minutes: sessionMinutes,
          variantId: sessionVariant,
          effortId: sessionEffort,
          difficultyScalePct: sessionDifficultyScalePct,
          fingerWorkoutId: sessionFingerWorkout,
          climbingGrade: state.profile.climbingGrade,
        },
        gearMode: sessionGearMode,
        equipmentIds: sessionEquipment,
        stationOverrides: coachStationOverrides,
        addedExercises: coachAddedExercises,
        currentSession: curSession,
        readinessScore: curSession?.readiness?.score ?? 80,
        crossAppContext: syncBridge?.getCachedCrossApp?.() || null,
        memories: getEffectiveMemories(),
      },
    });

    await applyPeerNoteActions(res.peerNoteActions);

    if (res.sessionConfigChanged && res.sessionConfig) {
      sessionPlanId = res.sessionConfig.planId === "fingers" ? "climb" : (res.sessionConfig.planId || sessionPlanId);
      if (res.sessionConfig.planId === "fingers" || res.sessionConfig.climbFocus === "fingers") {
        sessionClimbFocus = "fingers";
      } else if (res.sessionConfig.climbFocus === "full") {
        sessionClimbFocus = "full";
      }
      sessionMinutes = res.sessionConfig.minutes || sessionMinutes;
      sessionVariant = res.sessionConfig.variantId || sessionVariant;
      if (res.sessionConfig.difficultyScalePct != null && Number.isFinite(Number(res.sessionConfig.difficultyScalePct))) {
        setDifficultyScalePct(res.sessionConfig.difficultyScalePct);
      } else if (res.sessionConfig.effortId) {
        setEffortAndSyncScale(res.sessionConfig.effortId);
      }
      sessionFingerWorkout = res.sessionConfig.fingerWorkoutId || sessionFingerWorkout;
      if (res.sessionConfig.climbingGrade && res.sessionConfig.climbingGrade !== state.profile.climbingGrade) {
        state = { ...state, profile: { ...state.profile, climbingGrade: res.sessionConfig.climbingGrade } };
      }
      if (res.gearMode) sessionGearMode = res.gearMode;
      if (Array.isArray(res.equipmentIds)) {
        sessionEquipment = res.equipmentIds;
        const firstBoard = res.equipmentIds.find((id) => id === "bm1000" || id === "bm2000");
        activeBoardView = firstBoard === "bm2000" ? "2000" : firstBoard === "bm1000" ? "1000" : null;
      }
      activeStationIdx = -1;
      inspectedHoldKey = null;
    } else if (res.difficultyScalePct != null && Number.isFinite(Number(res.difficultyScalePct))) {
      setDifficultyScalePct(res.difficultyScalePct);
    }
    if (res.checkinChanged && res.checkIn) {
      checkIn = res.checkIn;
      writeStorage("checkin", checkIn);
    }
    if (res.profileChanged && res.profile) {
      state = { ...state, profile: res.profile };
      if (Number.isFinite(Number(res.profile.difficultyScalePct))) {
        setDifficultyScalePct(res.profile.difficultyScalePct);
      }
    }
    if (res.mesocycleChanged && res.mesocycle) {
      const usedAdjustMicrocycle = Boolean(res.trace?.toolCalls?.some((t) => t.name === "adjust_planned_microcycle"));
      let allowMeso = true;
      if (usedAdjustMicrocycle && hasActiveCoachSchedule(state)) {
        allowMeso = typeof window.confirm === "function"
          ? window.confirm("An active MCP Coach Plan schedule exists. Apply this local AI coach microcycle adjustment?")
          : true;
      }
      if (allowMeso) {
        state = {
          ...state,
          mesocycle: res.mesocycle,
          ...(usedAdjustMicrocycle && state.orchestratedSchedule && Object.keys(state.orchestratedSchedule).length > 0
            ? { orchestratedSchedule: stampLocalAthleteScheduleEntries(state) }
            : {}),
        };
        selectedWeek = res.mesocycle.currentWeek || selectedWeek;
      }
    }
    if (res.stationOverrides) {
      coachStationOverrides = res.stationOverrides;
    }
    const rebuiltSession = Boolean(res.trace?.toolCalls?.some((t) => t.name === "build_tailored_session"));
    if (
      res.sessionConfigChanged &&
      (rebuiltSession || !(Array.isArray(res.addedExercises) && res.addedExercises.length > 0))
    ) {
      coachAddedExercises = [];
    }
    if (Array.isArray(res.addedExercises) && res.addedExercises.length > 0) {
      for (const added of res.addedExercises) {
        const idx = coachAddedExercises.findIndex(
          (item) => item?.blockIdx === added?.blockIdx && item?.exercise?.id === added?.exercise?.id,
        );
        if (idx >= 0) {
          coachAddedExercises = coachAddedExercises.map((item, k) => (k === idx ? added : item));
        } else {
          coachAddedExercises = [...coachAddedExercises, added];
        }
      }
    }
    customizeDirty = false;
    if (res.sessionConfigChanged || res.profileChanged || res.mesocycleChanged || res.difficultyScalePct != null) {
      persistState();
    }

    coachHistory = [...coachHistory, { role: "assistant", content: res.reply }].slice(-16);
    writeStorage("coach.history", coachHistory);
    const newCandidates = detectMemoryCandidates(
      msg,
      res.reply,
      getEffectiveMemories(),
      state.deletedMemoryIds,
    );
    if (newCandidates.length > 0) {
      const existingIds = new Set(pendingMemoryCandidates.map((c) => c.id));
      pendingMemoryCandidates = [
        ...pendingMemoryCandidates,
        ...newCandidates.filter((c) => !existingIds.has(c.id)),
      ].slice(-4);
    }
    coachLastMeta = {
      changes: res.changes || [],
      skillsUsed: res.skillsUsed || [],
      trace: res.trace || null,
      fallbackReason: res.fallbackReason || null,
    };
  } finally {
    coachBusy = false;
    render();
  }
}

// Hydrate Floating Glass Command Dock & Header icons
document.querySelectorAll("nav.command-dock a[data-nav]").forEach((a) => {
  a.insertAdjacentHTML("afterbegin", icon(a.dataset.nav, 17));
});
const profileBtn = $('button[data-action="open-profile"]');
if (profileBtn) profileBtn.innerHTML = icon("user", 17);
const cmdkTrigger = $('button[data-action="open-cmdk"]');
if (cmdkTrigger) cmdkTrigger.insertAdjacentHTML("afterbegin", icon("command", 14));
applyTheme(theme);

function intro(kicker, title, desc, rightHtml = "") {
  const dateBadge = `<div class="date">${icon("calendar", 14)} ${fmtDate(Date.now(), {
    weekday: "short",
    month: "short",
    day: "numeric",
  })}</div>`;
  return `<section class="intro"><div><span class="kicker">${kicker}</span><h1 id="view-heading" tabindex="-1">${title}</h1><p class="subtitle">${desc}</p></div><div class="intro-actions">${rightHtml}${dateBadge}</div></section>`;
}

let activeFieldworkMeta = FIELDWORK_APP_META;

function renderFootline() {
  const label = formatFieldworkVersionLabel(activeFieldworkMeta);
  return `<footer class="footline"><b>FIELDWORK / KINETIC PRECISION LAB</b><span data-testid="app-version-meta">${escapeHtml(label)}</span></footer>`;
}

// ============================================================================
// Shared Telemetry Helpers
// ============================================================================

function preferredBoardModel() {
  const equip = getEffectiveSessionGear();
  const has1000 = equip.includes("bm1000");
  const has2000 = equip.includes("bm2000");
  if (has1000 && has2000) {
    if (activeBoardView === "2000" || activeBoardView === "1000") return activeBoardView;
    return equip.indexOf("bm2000") < equip.indexOf("bm1000") ? "2000" : "1000";
  }
  if (has2000) return "2000";
  if (has1000) return "1000";
  return null;
}

function resolveBoardModel(gear = "") {
  if (!gear || !gear.startsWith("Beastmaker")) return null;
  const equip = getEffectiveSessionGear();
  if (
    equip.includes("bm1000") &&
    equip.includes("bm2000") &&
    (activeBoardView === "1000" || activeBoardView === "2000")
  ) {
    return activeBoardView;
  }
  if (gear.includes("2000") && !gear.includes("1000")) return "2000";
  if (gear.includes("1000") && !gear.includes("2000")) return "1000";
  return preferredBoardModel() || "1000";
}

function formatPreviousBest(prev) {
  if (!prev) return "";
  const parts = [];
  if (prev.loadKg != null) parts.push(`${prev.loadKg >= 0 ? "+" : ""}${prev.loadKg} kg`);
  if (prev.reps) parts.push(`${prev.reps} reps`);
  if (prev.holdSec) parts.push(`${prev.holdSec}s`);
  if (prev.rpe) parts.push(`RPE ${prev.rpe}`);
  return parts.join(" · ");
}

function deltaKind(text) {
  const t = text.toLowerCase();
  if (t.includes("tendon") || t.includes("guardrail")) return "safety";
  if (t.includes("deload")) return "deload";
  if (t.includes("swap")) return "swap";
  if (t.includes("rest") || t.startsWith("-")) return "caution";
  if (t.startsWith("+") || t.includes("wave") || t.includes("progression")) return "progress";
  return "info";
}

function hasAlternatives(e) {
  const activeGearSet = new Set(getEffectiveSessionGear());
  const originalId = e?.originalId || e?.id;
  const origMeta = originalId ? getExerciseById(originalId) : null;
  const canRestore = Boolean(e?.swapped && origMeta && isExerciseCompatibleWithGear(origMeta, activeGearSet));
  if (!e?.alternatives) return canRestore;
  const { regressions = [], progressions = [], swaps = [] } = e.alternatives;
  const hasCompatible = (items = []) =>
    items.some((it) => {
      if (!it?.id || it.id === e.id) return false;
      const meta = getExerciseById(it.id);
      return Boolean(meta && isExerciseCompatibleWithGear(meta, activeGearSet));
    });
  return Boolean(
    canRestore || hasCompatible(regressions) || hasCompatible(progressions) || hasCompatible(swaps),
  );
}

function fingerSpecsMarkup(e) {
  if (!e) return "";
  const isWeightedNonHang = Boolean(e.loadEquipment && e.loadDisplay && !e.holdName);
  if (!isWeightedNonHang && !e.holdName && !e.gripType && !e.edgeMm && e.recommendedLoadPctBw == null) {
    return "";
  }
  const loadKg =
    e.targetLoadKg != null
      ? e.targetLoadKg
      : e.recommendedLoadKg != null
        ? e.recommendedLoadKg
        : null;
  const pctBwText =
    e.recommendedLoadPctBw != null
      ? `${e.recommendedLoadPctBw > 0 ? `+${e.recommendedLoadPctBw}` : e.recommendedLoadPctBw}% BW`
      : "";
  const loadText = isWeightedNonHang
    ? (e.loadDisplay || "")
    : loadKg != null
      ? `${loadKg > 0 ? `+${loadKg}` : loadKg === 0 ? "BW (0" : `${loadKg}`} kg${loadKg === 0 ? ")" : ""}${
          pctBwText ? ` · ${pctBwText}` : ""
        }`
      : pctBwText;

  const pills = [
    e.holdName
      ? `<span class="spec-badge hold">${escapeHtml(e.holdName)}${e.edgeMm ? ` · ${e.edgeMm} mm` : ""}</span>`
      : e.edgeMm
        ? `<span class="spec-badge hold">${e.edgeMm} mm edge</span>`
        : "",
    e.gripType ? `<span class="spec-badge">${escapeHtml(e.gripType)}</span>` : "",
    loadText ? `<span class="spec-badge load">${escapeHtml(loadText)}</span>` : "",
    e.loadRecipe ? `<span class="spec-badge">${escapeHtml(e.loadRecipe)}</span>` : "",
    e.gradeRange ? `<span class="spec-badge">${escapeHtml(e.gradeRange)}</span>` : "",
  ].filter(Boolean);

  return pills.length ? `<div class="finger-specs">${pills.join("")}</div>` : "";
}

// ============================================================================
// View 1: Stage-First Kinetic Precision Lab Cockpit (#today)
// ============================================================================

function rulerTicksMarkup(count = 16) {
  return `<div class="ruler-ticks" aria-hidden="true">${Array.from({ length: count }, (_, i) => `<i class="${i % 4 === 0 ? "major" : ""}"></i>`).join("")}</div>`;
}

function renderHoldInspector(model, holdKey, activeEx) {
  const spec = getBoardHoldSpec(model, holdKey);
  const stats = getHoldStats(state, holdKey);
  const swapTarget = stats.matchingExercises.find((m) => m.id !== activeEx.id) || stats.matchingExercises[0];
  return `<div class="hold-inspector" id="hold-inspector">
    <div class="hold-inspector-head">
      <div>
        <span class="micro" style="color:var(--mint-ink);">Hold Inspector · BM${model}</span>
        <h4>${escapeHtml(spec.label)}</h4>
      </div>
      ${
        inspectedHoldKey
          ? `<button type="button" class="tiny-btn" data-action="clear-hold-inspect">Active drill</button>`
          : `<span class="spec-badge hold">${icon("crosshair", 11)} Active</span>`
      }
    </div>
    <p class="help" style="margin-top:4px;">${escapeHtml(spec.instruction)}</p>
    <div class="hold-inspector-stats">
      <span class="spec-badge">${stats.sessions} session${stats.sessions === 1 ? "" : "s"}</span>
      <span class="spec-badge load">Best: ${stats.bestLoadKg != null ? `${stats.bestLoadKg >= 0 ? "+" : ""}${stats.bestLoadKg} kg` : "—"}</span>
      ${stats.lastRpe != null ? `<span class="spec-badge">Last RPE ${stats.lastRpe}</span>` : ""}
      ${
        swapTarget && swapTarget.id !== activeEx.id
          ? `<button type="button" class="tiny-btn" data-quick-swap="${escapeHtml(activeEx.originalId || activeEx.id)}:${escapeHtml(swapTarget.id)}">${icon("swap", 11)} Use ${escapeHtml(swapTarget.name)}</button>`
          : ""
      }
    </div>
  </div>`;
}

function renderReadinessDrawer(session) {
  const r = session.readiness;
  const activeZones = BODY_ZONES.filter((z) => (checkIn.soreness[z.id] || 0) > 0);
  const puckX = ((checkIn.sleep - 1) / 4) * 100;
  const puckY = (1 - (checkIn.energy - 1) / 4) * 100;

  return `
  <details class="readiness-drawer" id="readiness-studio" ${readinessDrawerOpen ? "open" : ""}>
    <summary>
      <div class="readiness-drawer-left">
        <div class="gauge-box" style="width:52px;height:52px;">
          ${readinessRingSVG(r.score, r.band, 52)}
          <div class="gauge-center">
            <span class="gauge-score" style="font-size:15px;">${r.score}</span>
          </div>
        </div>
        <div>
          <span class="micro" style="color:var(--mint-ink);">10s Readiness & Tendon Check-in · ${escapeHtml(r.label)}</span>
          <div style="font-size:13.5px;font-weight:620;margin-top:2px;">${escapeHtml(session.coachHeadline)}</div>
        </div>
      </div>
      <div class="readiness-drawer-right">
        <div class="delta-chips">
          ${session.adaptations
            .slice(0, 3)
            .map((a) => `<span class="delta-chip">${escapeHtml(a.title)}</span>`)
            .join("")}
        </div>
        <span class="turn">${icon("chevron", 15)}</span>
      </div>
    </summary>

    <div class="readiness-drawer-body">
      <div class="readiness-lab-grid">
        <div class="readiness-pad-wrap">
          <div class="panel-head" style="margin-bottom:8px;">
            <span class="micro">Drag Readiness Pad (Sleep × Energy)</span>
            <span class="spec-badge">Sleep ${checkIn.sleep}/5 · Energy ${checkIn.energy}/5</span>
          </div>
          <div class="readiness-pad" id="readiness-pad" role="application" aria-label="2D Readiness Pad: Sleep ${checkIn.sleep} of 5, Energy ${checkIn.energy} of 5. Use arrow keys or drag to adjust." tabindex="0">
            <span class="pad-axis-top">High Energy</span>
            <span class="pad-axis-bottom">Fatigued</span>
            <span class="pad-axis-left">Low Sleep</span>
            <span class="pad-axis-right">Rested</span>
            <div class="pad-puck" style="left:${puckX}%;top:${puckY}%;"></div>
          </div>
          <div class="checkin-row" style="margin-top:12px;">
            <span class="checkin-label">${icon("flame", 14)} Drive & focus</span>
            <div class="scale-pills" role="group" aria-label="Motivation 1 to 5">
              ${[1, 2, 3, 4, 5]
                .map(
                  (v) =>
                    `<button type="button" class="scale-pill ${checkIn.motivation === v ? "on" : ""}" aria-pressed="${checkIn.motivation === v}" data-checkin="motivation" data-value="${v}">${v}</button>`,
                )
                .join("")}
            </div>
          </div>
        </div>

        <div class="body-map-panel">
          <div class="body-map-head">
            <span>Tendon & Joint Soreness Map</span>
            ${
              activeZones.length
                ? `<button type="button" class="textlink" data-action="clear-soreness">Clear (${activeZones.length})</button>`
                : `<span>Tap zone to cycle 0→3</span>`
            }
          </div>
          <div class="soreness-svgs">
            ${handPulleySVG(checkIn.soreness)}
            ${bodyMapSVG(checkIn.soreness)}
          </div>
          <div class="zone-pills" role="group" aria-label="Body zone soreness toggles">
            ${BODY_ZONES.map((z) => {
              const rawLvl = Number(checkIn.soreness[z.id]);
              const lvl = Number.isFinite(rawLvl) ? Math.max(0, Math.min(3, Math.round(rawLvl))) : 0;
              return `<button type="button" class="zone-pill" data-zone="${z.id}" data-level="${lvl}" title="${z.name}: ${SORENESS_LABELS[lvl]}">${escapeHtml(z.name.split(" ")[0])}${lvl ? ` · ${lvl}` : ""}</button>`;
            }).join("")}
          </div>
        </div>
      </div>
    </div>
  </details>`;
}

function formatIntervalChip(ex) {
  const iv = ex?.intervals;
  if (!iv || iv.mode === "standard") return "";
  if (iv.mode === "repeater") return `${iv.workSec}:${iv.restSec} × ${iv.reps}`;
  if (iv.mode === "hang") return `${iv.workSec}s ${isPinchExercise(ex) ? "pinch" : "hang"} × ${iv.sets}${iv.perSide ? " /side" : ""}`;
  if (iv.mode === "tabata") return `TABATA ${iv.workSec}:${iv.restSec}`;
  if (iv.mode === "emom") return `EMOM ${iv.workSec}s`;
  if (iv.mode === "amrap") return `AMRAP ${iv.workSec}s`;
  if (iv.mode === "circuit") return `CIRCUIT ${iv.workSec}s`;
  return "";
}

const DEMAND_BAND_LABEL = {
  max_sweat: "Max Sweat",
  high: "High Demand",
  moderate: "Moderate",
  neural: "Neural / Power",
  recovery: "Recovery",
};

function renderCoachHomeCard(session) {
  const connected = Boolean(coachSettings.apiKey);
  const activeModelLabel = getModelDisplayLabel(coachSettings);
  const quickChips = [
    { label: "20 min bodyweight", prompt: "Build a 20 min bodyweight session" },
    { label: "Sore fingers — adjust", prompt: "My fingers feel sore today, adjust my session safely" },
    { label: "Make it harder", prompt: "Make today's session harder" },
    { label: "Easy recovery", prompt: "Make today an easy recovery and mobility session" },
  ];

  const threadHtml = coachHistory.length
    ? `<div class="coach-thread" aria-live="polite">
        ${coachHistory
          .slice(-6)
          .map(
            (m) =>
              `<div class="coach-msg ${m.role === "user" ? "user" : "assistant"}">${escapeHtml(m.content)}</div>`,
          )
          .join("")}
      </div>`
    : `<div class="coach-msg assistant">
        Tell me how you feel, how much time you have, or what gear is nearby — I'll tailor today's workout safely around your joints and goals.
      </div>`;

  const pillsHtml =
    coachLastMeta.changes.length || coachLastMeta.skillsUsed.length
      ? `<div class="coach-pills-row">
          ${coachLastMeta.skillsUsed
            .map((s) => `<span class="coach-skill-pill">${icon("spark", 11)} ${escapeHtml(s.name)}</span>`)
            .join("")}
          ${coachLastMeta.changes
            .slice(0, 3)
            .map(
              (c) =>
                `<span class="coach-change-pill" data-kind="${escapeHtml(c.kind || "info")}" title="${escapeHtml(c.detail || "")}">${escapeHtml(c.title)}</span>`,
            )
            .join("")}
        </div>`
      : "";

  const traceHtml = coachLastMeta.trace
    ? `<details class="coach-trace">
        <summary>Harness trace · ${escapeHtml(coachLastMeta.trace.model)} · ${coachLastMeta.trace.toolCalls?.length || 0} tool calls</summary>
        <div class="coach-trace-body">
          <div><b>Skills:</b> ${escapeHtml((coachLastMeta.trace.skills || []).join(", "))}</div>
          <div><b>Tools:</b> ${escapeHtml((coachLastMeta.trace.toolCalls || []).map((t) => t.name).join(" → ") || "none")}</div>
          ${
            coachLastMeta.trace.guardrailsApplied?.length
              ? `<div><b>Guardrails:</b> ${escapeHtml(coachLastMeta.trace.guardrailsApplied.join(" | "))}</div>`
              : ""
          }
          ${
            coachLastMeta.fallbackReason
              ? `<div><b>Fallback:</b> ${escapeHtml(coachLastMeta.fallbackReason)}</div>`
              : ""
          }
        </div>
      </details>`
    : "";

  const crossSummary = summarizePeerLoadForFieldwork(syncBridge?.getCachedCrossApp?.() || null);
  const peerNotesHtml =
    crossSummary.available && (crossSummary.hardRunWithin48h || crossSummary.heavyClimbWithin48h)
      ? `<div class="peer-coach-banner" role="region" aria-label="Cross-App Recovery Context">
          <div class="peer-coach-head">
            <b>Cross-App Recovery Context</b>
            <span>${crossSummary.heavyClimbWithin48h ? "Heavy climbing/finger load (48h)" : "Heavy running load (48h)"}</span>
          </div>
          <div class="peer-note-item"><p>${escapeHtml(crossSummary.summaryLine)}</p></div>
        </div>`
      : "";

  const providerLabel = coachSettings.provider === "gemini" ? "Gemini" : "DeepSeek";
  const memoryCandidatesHtml =
    pendingMemoryCandidates.length > 0
      ? `<div class="memory-candidates-box" role="region" aria-label="Save to Memory suggestions">
          <div class="micro" style="margin-bottom:6px;">Save to Memory?</div>
          ${pendingMemoryCandidates
            .map(
              (c) => `<div class="memory-candidate-chip" data-memory-id="${escapeHtml(c.id)}">
                <span class="spec-badge">${escapeHtml(c.category || "fact")}</span>
                <span class="memory-candidate-text">${escapeHtml(c.fact)}</span>
                <div class="memory-candidate-actions">
                  <button type="button" class="tiny-btn primary" data-action="memorize-candidate" data-memory-id="${escapeHtml(c.id)}">Memorize</button>
                  <button type="button" class="tiny-btn" data-action="edit-memory-candidate" data-memory-id="${escapeHtml(c.id)}">Edit</button>
                  <button type="button" class="tiny-btn" data-action="dismiss-memory-candidate" data-memory-id="${escapeHtml(c.id)}">Dismiss</button>
                </div>
              </div>`,
            )
            .join("")}
        </div>`
      : "";

  const confirmedMemories = getEffectiveMemories();
  const memoriesListHtml =
    confirmedMemories.length > 0
      ? `<details class="coach-trace" style="margin-top:8px;">
          <summary>Coach Memories (${confirmedMemories.length})</summary>
          <div class="coach-trace-body">
            ${confirmedMemories
              .map(
                (m) => `<div class="memory-saved-row">
                  <span><span class="spec-badge">${escapeHtml(m.category || "fact")}</span> ${escapeHtml(m.fact)}</span>
                  <button type="button" class="tiny-btn" data-action="delete-coach-memory" data-memory-id="${escapeHtml(m.id)}" aria-label="Delete memory">×</button>
                </div>`,
              )
              .join("")}
          </div>
        </details>`
      : "";

  const cachedCrossApp = syncBridge?.getCachedCrossApp?.() || null;
  const unreadNotesCount = Array.isArray(cachedCrossApp?.activePeerNotes)
    ? cachedCrossApp.activePeerNotes.filter((n) => !n.acknowledgedAt).length
    : 0;

  return `<section class="coach-panel ${coachPanelOpen ? "" : "is-collapsed"}" data-coach-panel="home" aria-label="AI Strength Coach">
    <div class="coach-panel-head">
      <button type="button" class="coach-panel-toggle" data-action="toggle-coach-panel" aria-expanded="${coachPanelOpen}">
        <span class="coach-avatar">${icon("spark", 18)}</span>
        <span style="text-align:left;">
          <strong style="display:block;font-size:17px;line-height:1.2;">AI Coach${unreadNotesCount > 0 && !coachPanelOpen ? ` <span class="spec-badge">${unreadNotesCount} note${unreadNotesCount === 1 ? "" : "s"}</span>` : ""}</strong>
          <span class="help">${connected ? `${providerLabel} ${escapeHtml(activeModelLabel)} connected` : "Local Coach active · Connect Gemini or DeepSeek"}</span>
        </span>
        <span class="coach-panel-chevron">${coachPanelOpen ? "Hide" : "Expand"} ${icon("chevronRight", 13)}</span>
      </button>
      <button type="button" class="tiny-btn" data-action="open-coach-settings">
        ${icon("key", 12)} ${connected ? escapeHtml(activeModelLabel) : "Add API Key"}
      </button>
    </div>

    <div class="coach-panel-body" ${coachPanelOpen ? "" : "hidden"}>
      ${peerNotesHtml}
      ${threadHtml}
      ${memoryCandidatesHtml}
      ${pillsHtml}
      ${traceHtml}
      ${memoriesListHtml}

      <div class="coach-quick-chips" role="group" aria-label="Quick coach requests">
        ${quickChips
          .map(
            (q) =>
              `<button type="button" class="coach-chip-btn" data-coach-prompt="${escapeHtml(q.prompt)}" ${coachBusy ? "disabled" : ""}>${escapeHtml(q.label)}</button>`,
          )
          .join("")}
      </div>

      <form class="coach-composer" data-coach-form="home">
        <input
          type="text"
          id="coach-input"
          placeholder="${coachBusy ? "Coach is tailoring your session..." : "Ask Coach (e.g. '25 min core, sore right shoulder')..."}"
          aria-label="Message AI Coach"
          ${coachBusy ? "disabled" : ""}
        />
        <button type="submit" class="primary" ${coachBusy ? "disabled" : ""}>
          ${icon("send", 14)} ${coachBusy ? "Thinking…" : "Ask"}
        </button>
      </form>
    </div>
  </section>`;
}

function renderQuickStartCard() {
  const goalOptions = [
    { id: "cali", label: "General Strength" },
    { id: "climb", label: "Climbing & Fingers" },
    { id: "run", label: "Running Support" },
    { id: "hands", label: "Handstand" },
  ];
  const durations = [15, 30, 45];

  return `<section class="quickstart-card" aria-label="Quick start">
    <div class="quickstart-head">
      <div>
        <span class="kicker">Welcome to Fieldwork</span>
        <h2>Pick a goal &amp; start in 2 taps</h2>
        <p class="help">Safe bodyweight defaults — no setup wizard required. Add equipment anytime below.</p>
      </div>
      <button type="button" class="tiny-btn" data-action="dismiss-quickstart" aria-label="Dismiss quick start">Hide</button>
    </div>
    <div class="quickstart-row">
      <span class="micro">1. Focus</span>
      <div class="hardware-pills" role="group" aria-label="Quick start focus">
        ${goalOptions
          .map(
            (g) =>
              `<button type="button" class="hw-pill ${sessionPlanId === g.id ? "on" : ""}" aria-pressed="${sessionPlanId === g.id}" data-quickstart-plan="${g.id}">${icon(g.id, 14)}<span>${g.label}</span></button>`,
          )
          .join("")}
      </div>
    </div>
    <div class="quickstart-row">
      <span class="micro">2. Time</span>
      <div class="hardware-pills" role="group" aria-label="Quick start duration">
        ${durations
          .map(
            (m) =>
              `<button type="button" class="hw-pill ${sessionMinutes === m ? "on" : ""}" aria-pressed="${sessionMinutes === m}" data-quickstart-minutes="${m}">${m} min</button>`,
          )
          .join("")}
      </div>
    </div>
  </section>`;
}

function formatMuscleLabel(mId) {
  return MUSCLE_TAXONOMY[mId]?.label || String(mId || "").replace(/_/g, " ");
}

function renderExerciseMetaChips(ex, { highlightMuscles = [] } = {}) {
  if (!ex) return "";
  const meta = ex.difficulty != null && ex.primaryMuscles ? ex : getExerciseMetadata(ex.id) || ex;
  if (!meta || meta.difficulty == null) return "";
  const tier = meta.tier || "intermediate";
  const primary = Array.isArray(meta.primaryMuscles) ? meta.primaryMuscles : [];
  const secondary = Array.isArray(meta.secondaryMuscles) ? meta.secondaryMuscles : [];
  const highlightSet =
    Array.isArray(highlightMuscles) && highlightMuscles.length
      ? new Set(highlightMuscles)
      : null;
  const stim = meta.primaryStimulus ? String(meta.primaryStimulus).replace(/_/g, " ") : "";
  const recH = meta.recoveryHours;
  return `<div class="exercise-meta-chips">
    <span class="meta-diff-pill" data-tier="${escapeHtml(tier)}">Diff ${meta.difficulty}/10 · ${escapeHtml(tier)}</span>
    ${primary.map((m) => `<span class="muscle-chip primary${highlightSet?.has(m) ? " is-matched" : ""}">1.0x ${escapeHtml(formatMuscleLabel(m))}</span>`).join("")}
    ${secondary.map((m) => `<span class="muscle-chip secondary${highlightSet?.has(m) ? " is-matched" : ""}">0.5x ${escapeHtml(formatMuscleLabel(m))}</span>`).join("")}
    ${stim ? `<span class="stimulus-tag">${escapeHtml(stim)}</span>` : ""}
    ${recH ? `<span class="recovery-tag">${recH}h recovery</span>` : ""}
  </div>`;
}

function getCoachPlanEntries() {
  const today = todayIsoKey();
  const sched = state.orchestratedSchedule;
  if (sched && typeof sched === "object") {
    const activeDates = Object.keys(sched)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= today && isActiveScheduleEntry(sched[d]))
      .sort();
    if (activeDates.length > 0) {
      return activeDates.map((d) => sched[d]);
    }
  }
  const plan = state.orchestratedPlan;
  if (plan && typeof plan === "object") {
    const list = Array.isArray(plan.sessions) && plan.sessions.length
      ? plan.sessions
      : Array.isArray(plan.days)
        ? plan.days
        : [];
    return list.filter((s) => isActiveScheduleEntry(s));
  }
  return [];
}

function renderCoachPlanBanner() {
  const plan = state.orchestratedPlan;
  const sessions = getCoachPlanEntries();
  if (!plan && sessions.length === 0) return "";
  const first = sessions[0] || {};
  const isLocalOrigin =
    (first.origin === "athlete" || first.orchestratedBy === "athlete") ||
    (!first.origin && !first.orchestratedBy && (plan?.origin === "athlete" || plan?.orchestratedBy === "athlete"));
  const originBadge = isLocalOrigin ? "Local Plan" : "MCP Coach Plan";
  const focusText = first.focus || plan?.focus || "";
  const rationaleText = first.rationale || plan?.rationale || "";
  const targetRpe = first.targetRpe ?? plan?.targetRpe ?? null;

  return `<section class="coach-plan-banner" aria-label="${escapeHtml(originBadge)}">
    <div class="sztab-banner-head">
      <div class="sztab-banner-title-wrap">
        <span class="coach-plan-badge sztab-badge">${escapeHtml(originBadge)}</span>
        ${targetRpe != null ? `<span class="rationale-badge" data-kind="target">Target RPE ${escapeHtml(String(targetRpe))}</span>` : ""}
        ${plan?.weekStart && plan?.weekEnd ? `<span class="micro">${escapeHtml(plan.weekStart)} – ${escapeHtml(plan.weekEnd)}</span>` : ""}
      </div>
    </div>
    ${focusText ? `<p class="help sztab-banner-rationale"><b>Focus:</b> ${escapeHtml(focusText)}</p>` : ""}
    ${rationaleText ? `<p class="help sztab-banner-rationale">${escapeHtml(rationaleText)}</p>` : ""}
    ${
      sessions.length > 0
        ? `<div class="sztab-session-list">
            ${sessions
              .slice(0, 4)
              .map((s, idx) => {
                const muscles = (s.targetMuscles || plan?.targetMuscles || []).slice(0, 3);
                const avgDiff = s.averageDifficulty ?? s.difficulty;
                const sOrigin = s.origin === "athlete" || s.orchestratedBy === "athlete" ? "Local Plan" : "MCP Coach Plan";
                const activeOrchSess = getActiveOrchestratedSession();
                const isActiveChip = Boolean(s.date && activeOrchSess?.date === s.date);
                return `<div class="sztab-session-chip">
                  <div class="sztab-session-info">
                    <b>${escapeHtml(s.title || titleFor[s.planId] || s.planId || `Session ${idx + 1}`)}</b>
                    <div class="sztab-session-tags">
                      ${isActiveChip ? `<span class="rationale-badge" data-kind="progress">Active</span>` : ""}
                      ${s.date ? `<span class="spec-badge">${escapeHtml(s.date)}</span>` : ""}
                      <span class="spec-badge">${escapeHtml(sOrigin)}</span>
                      ${s.targetRpe != null ? `<span class="rationale-badge" data-kind="target">RPE ${escapeHtml(String(s.targetRpe))}</span>` : ""}
                      ${avgDiff != null ? `<span class="meta-diff-pill">Diff ${avgDiff}/10</span>` : ""}
                      ${muscles.map((m) => `<span class="muscle-chip primary">${escapeHtml(formatMuscleLabel(m))}</span>`).join("")}
                    </div>
                  </div>
                  <button type="button" class="tiny-btn" data-action="load-coach-plan-session" data-coach-plan-idx="${idx}" ${s.date ? `data-coach-plan-date="${escapeHtml(s.date)}"` : ""}>Load in Today</button>
                </div>`;
              })
              .join("")}
          </div>`
        : ""
    }
  </section>`;
}

function renderTodayView() {
  const session = getAdaptiveSession();
  updateHeaderTelemetry(session);
  currentStations = flattenStations(session);

  if (activeStationIdx < 0 || activeStationIdx >= currentStations.length) {
    const firstMain = currentStations.findIndex((s) => s.blockIdx === 1);
    activeStationIdx = firstMain >= 0 ? firstMain : 0;
  }
  const activeEx = currentStations[activeStationIdx] || currentStations[0];
  const gear = getEffectiveSessionGear();
  const gr = gradeById(state.profile.climbingGrade);
  const bwKg = state.profile.benchmarks.bodyweightKg;
  const demand = session.demand;
  const mainBlock = session.blocks?.[1];
  const gradeIdx = Math.max(0, climbingGrades.findIndex((g) => g.id === gr.id));
  const gradePct = (gradeIdx / Math.max(1, climbingGrades.length - 1)) * 100;
  const minPct = ((sessionMinutes - 15) / (90 - 15)) * 100;

  const boardModel = resolveBoardModel(activeEx?.gear);
  const showBoardPane = Boolean(boardModel);
  const activeHoldKey = inspectedHoldKey || activeEx?.boardHoldKey || activeEx?.id || "large-edge";

  const prevStr = formatPreviousBest(activeEx?.previousBest);
  const activeIntervalChip = formatIntervalChip(activeEx);
  const activeBadges = [
    ...(activeEx?.deltas || []).map(
      (d) => `<span class="rationale-badge" data-kind="${deltaKind(d)}">${escapeHtml(d)}</span>`,
    ),
    activeIntervalChip
      ? `<span class="spec-badge hold">${icon("clock", 11)} ${escapeHtml(activeIntervalChip)}</span>`
      : "",
    activeEx?.targetRpe
      ? `<span class="rationale-badge" data-kind="target">Target RPE ${activeEx.targetRpe}</span>`
      : "",
    prevStr
      ? `<span class="ghost-line">${icon("trophy", 11)} Best: ${escapeHtml(prevStr)}</span>`
      : "",
  ]
    .filter(Boolean)
    .join("");

  const climbFocusPills =
    sessionPlanId === "climb"
      ? `<button type="button" class="hw-pill ${sessionClimbFocus === "full" ? "on" : ""}" aria-pressed="${sessionClimbFocus === "full"}" data-climb-focus="full">Full Climbing</button>
         <button type="button" class="hw-pill ${sessionClimbFocus === "fingers" ? "on" : ""}" aria-pressed="${sessionClimbFocus === "fingers"}" data-climb-focus="fingers">Fingerboard Focus</button>
         <span class="strip-divider" aria-hidden="true"></span>`
      : "";

  const protocolOrStyleStrip =
    sessionPlanId === "climb" && sessionClimbFocus === "fingers"
      ? `<div class="protocol-strip" role="group" aria-label="Climbing focus and Beastmaker finger protocol">
          ${climbFocusPills}
          ${fingerWorkouts
            .map(
              (fw) =>
                `<button type="button" class="hw-pill ${sessionFingerWorkout === fw.id ? "on" : ""}" aria-pressed="${sessionFingerWorkout === fw.id}" data-finger-workout="${fw.id}" title="${escapeHtml(fw.description)}">${shortProtocolLabel[fw.id] || fw.name}</button>`,
            )
            .join("")}
        </div>`
      : `<div class="protocol-strip" role="group" aria-label="Workout style and effort">
          ${climbFocusPills}
          ${sessionVariants
            .map(
              (v) =>
                `<button type="button" class="hw-pill ${sessionVariant === v.id ? "on" : ""}" aria-pressed="${sessionVariant === v.id}" data-variant="${v.id}">${v.name}</button>`,
            )
            .join("")}
          <span class="strip-divider" aria-hidden="true"></span>
          ${effortLevels
            .map(
              (lv) =>
                `<button type="button" class="hw-pill ${sessionEffort === lv.id ? "on" : ""}" aria-pressed="${sessionEffort === lv.id}" data-effort="${lv.id}">${lv.name}</button>`,
            )
            .join("")}
          ${
            sessionPlanId === "hands"
              ? `<span class="strip-divider" aria-hidden="true"></span>${Object.entries(handstandStages)
                  .map(
                    ([sid, [sname]]) =>
                      `<button type="button" class="hw-pill ${state.profile.handstandStage === sid ? "on" : ""}" aria-pressed="${state.profile.handstandStage === sid}" data-hs-stage="${sid}">${sname}</button>`,
                  )
                  .join("")}`
              : ""
          }
        </div>`;

  const gearSummary =
    sessionGearMode === "bodyweight" || !gear.length
      ? "Bodyweight only"
      : gear.map((id) => equipment.find((e) => e.id === id)?.name || id).join(", ");

  const draft = loadPlayerDraft();
  const draftBannerHtml = draft
    ? `<div class="autoreg-alert" data-status="ready" role="status" style="margin-bottom:14px;">
        <div>
          <b>Unsaved workout in progress (${draft.loggedCount} set${draft.loggedCount === 1 ? "" : "s"} logged)</b>
          <div class="help" style="color:var(--ink-soft);margin-top:2px;">Resume where you left off to save &amp; adapt your next sessions.</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="primary" data-action="resume-draft">${icon("play", 13)} Resume &amp; Finish</button>
          <button type="button" class="tiny-btn" data-action="discard-draft">Discard</button>
        </div>
      </div>`
    : "";

  const enabledSeconds = session.blocks.reduce(
    (sum, b, idx) => sum + (includedBlocks[idx] ? (b.seconds || 0) : 0),
    0,
  );
  const isWarmupOnly = includedBlocks[0] && !includedBlocks[1] && !includedBlocks[2];

  const orchestratedToday = getActiveOrchestratedSession();
  const todayStr = todayIsoKey();
  const todayRestEntry = getTodayOrchestratedRestEntry();
  const orchestratedOriginBadge = orchestratedToday
    ? (orchestratedToday.origin === "athlete" || orchestratedToday.orchestratedBy === "athlete"
        ? "Local Plan"
        : "MCP Coach Plan")
    : "";
  const isTodayOrch = Boolean(orchestratedToday && orchestratedToday.date === todayStr);
  const heroKicker = orchestratedToday
    ? (isTodayOrch ? "Today's MCP Coach Plan" : `Next MCP Coach Plan · ${orchestratedToday.date}`)
    : "Today's Tailored Session";
  const heroTitle = orchestratedToday?.title || titleFor[session.planId] || session.planName;
  const heroDescription = orchestratedToday?.description || orchestratedToday?.focusLabel || orchestratedToday?.focus || "";
  const heroRationale = orchestratedToday?.rationale || "";

  return `<div class="coach-home">
    <h1 id="view-heading" class="sr" tabindex="-1">Coach Home</h1>

    ${draftBannerHtml}

    ${(() => {
      const calRuns = Array.isArray(state.runningCalendar?.sessions) ? state.runningCalendar.sessions : [];
      if (calRuns.length === 0) return "";
      const todayIso = todayIsoKey();
      const tomorrowIso = new Date((Date.parse(`${todayIso}T12:00:00Z`) || Date.now()) + 86400000).toISOString().slice(0, 10);
      const keyUpcoming = calRuns.filter(
        (r) =>
          (r.date === todayIso || r.date === tomorrowIso) &&
          (r.intensity === "hard" || r.modality === "long" || r.modality === "tempo" || r.modality === "intervals" || Number(r.distanceKm || 0) >= 14 || Number(r.durationMin || 0) >= 60),
      );
      if (keyUpcoming.length === 0) return "";
      const run0 = keyUpcoming[0];
      const whenLbl = run0.date === todayIso ? "Today" : "Tomorrow";
      const metrics = [run0.distanceKm ? `${run0.distanceKm} km` : null, run0.durationMin ? `${run0.durationMin}m` : null].filter(Boolean).join(" · ");
      return `<div class="running-awareness-banner" role="status" aria-label="Upcoming key run awareness">
        <span class="spec-badge">${escapeHtml(whenLbl)} Run</span>
        <span><b>${escapeHtml(run0.title || "Key Run")}</b>${metrics ? ` (${escapeHtml(metrics)})` : ""} — protect lower-body eccentric recovery.</span>
      </div>`;
    })()}

    ${
      todayRestEntry && !isTodayOrch
        ? `<div class="mcp-rest-notice" role="status">
            <span class="spec-badge coach-plan-badge">Rest Today (${escapeHtml(todayStr)})</span>
            <span><b>${escapeHtml(todayRestEntry.title || "Scheduled Rest")}</b>${todayRestEntry.rationale ? ` — ${escapeHtml(todayRestEntry.rationale)}` : ""}</span>
          </div>`
        : ""
    }

    ${renderCoachPlanBanner()}

    <section class="session-hero-card" aria-label="Today's tailored workout">
      <div class="session-hero-top">
        <div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="kicker">${escapeHtml(heroKicker)}</span>
            ${orchestratedToday ? `<span class="spec-badge coach-plan-badge">${escapeHtml(orchestratedOriginBadge)}</span>` : ""}
            ${orchestratedToday?.targetRpe != null ? `<span class="rationale-badge" data-kind="target">Target RPE ${escapeHtml(String(orchestratedToday.targetRpe))}</span>` : ""}
          </div>
          <h2 class="session-hero-title">${escapeHtml(heroTitle)} · ${isWarmupOnly ? `Warm-up only (${fmtDuration(enabledSeconds)})` : `${Math.max(1, Math.round(enabledSeconds / 60))} min`}</h2>
          ${heroDescription ? `<p class="help mcp-session-desc">${escapeHtml(heroDescription)}</p>` : ""}
          ${heroRationale && heroRationale !== heroDescription ? `<p class="help" style="margin:4px 0 0;">${icon("spark", 11)} ${escapeHtml(heroRationale)}</p>` : ""}
          <div class="session-hero-meta">
            <span class="spec-badge">${escapeHtml(gearSummary)}</span>
            <span class="spec-badge">${currentStations.length} exercises</span>
            <span class="spec-badge">Readiness ${session.readiness.score}/100</span>
            ${
              demand
                ? `<span class="demand-badge" data-band="${escapeHtml(demand.demandBand)}">${icon("flame", 11)} Sweat ${demand.sweatScore}/100 · ${escapeHtml(DEMAND_BAND_LABEL[demand.demandBand] || demand.demandBand)}</span>`
                : ""
            }
          </div>
        </div>
        <button type="button" class="primary accent-cta" data-action="start">
          ${icon("play", 15)} Start Workout ${icon("arrow", 15)}
        </button>
      </div>

      ${renderBlockSelectorStrip()}

      ${(() => {
        const coachBlocksList = (session.blocks || []).filter((b) => b?.isCoachBlock);
        if (coachBlocksList.length === 0) return "";
        return `<div class="coach-blocks-list" role="region" aria-label="Planned workout blocks">
          ${coachBlocksList
            .map((b) => {
              const roundsLbl = `${b.rounds} ${b.rounds === 1 ? "round" : "rounds"}`;
              const restLbl = b.restSecBetweenRounds ? ` · ${b.restSecBetweenRounds} s rest` : "";
              const rows = (b.exercises || [])
                .map((ex) => {
                  const doseMode = ex.doseMode || resolveExerciseDoseMode(ex);
                  const targetParts = [];
                  if (ex.targetReps != null) {
                    targetParts.push(
                      doseMode === "perSide"
                        ? `${ex.targetReps} / side`
                        : doseMode === "alternating"
                          ? `${ex.targetReps} total · alternating`
                          : `${ex.targetReps} reps`,
                    );
                  } else if (ex.targetHoldSec != null) {
                    targetParts.push(
                      doseMode === "perSide"
                        ? `${ex.targetHoldSec} s / side`
                        : doseMode === "alternating"
                          ? `${ex.targetHoldSec}s · alternating`
                          : `${ex.targetHoldSec}s`,
                    );
                  }
                  if (ex.loadKg != null) targetParts.push(ex.loadKg > 0 ? `+${ex.loadKg} kg` : `${ex.loadKg} kg`);
                  if (ex.targetRir != null) targetParts.push(`RIR ${ex.targetRir}`);
                  return `<div class="coach-block-ex-row">
                    <b>${escapeHtml(ex.name)}</b>
                    <span class="help">${escapeHtml(targetParts.join(" · ") || ex.dose || "")}</span>
                  </div>`;
                })
                .join("");
              return `<div class="coach-block-card">
                <div class="coach-block-head">
                  <strong>${escapeHtml(b.name)}</strong>
                  <span class="spec-badge">${escapeHtml(roundsLbl)}${escapeHtml(restLbl)}</span>
                </div>
                <div class="coach-block-exercises">${rows}</div>
              </div>`;
            })
            .join("")}
        </div>`;
      })()}

      <div class="metro-track" role="group" aria-label="Workout stations">
        ${currentStations
          .map((st, idx) => {
            const isAct = idx === activeStationIdx;
            const stBoard = resolveBoardModel(st.gear);
            const ivChip = formatIntervalChip(st);
            return `<button type="button" class="metro-node ${isAct ? "active" : ""}" data-station="${idx}" ${isAct ? 'aria-current="step"' : ""}>
              <div class="metro-node-top">
                <span class="metro-idx">0${idx + 1}</span>
                <span class="metro-block">${st.blockShort}</span>
              </div>
              <b>${escapeHtml(st.name)}</b>
              <small>${escapeHtml(st.holdName || st.gear)}${st.loadDisplay ? ` · ${escapeHtml(st.loadDisplay)}` : (st.targetLoadKg != null ? ` · ${st.targetLoadKg >= 0 ? "+" : ""}${st.targetLoadKg}kg` : "")}${ivChip ? ` · ${escapeHtml(ivChip)}` : ""}</small>
              ${stBoard ? `<div class="mini-board-preview" style="width:100%;margin-top:6px;">${boardGuideSVG(stBoard, st.boardHoldKey || st.id, { compact: true })}</div>` : ""}
            </button>`;
          })
          .join("")}
      </div>

      ${
        activeEx
          ? `<div class="active-station-card">
              <div class="active-station-info">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span class="local-label">${escapeHtml(activeEx.blockName)}</span>
                  <span class="time-tag">${fmtDuration(activeEx.seconds)}</span>
                </div>
                <h3 style="margin:4px 0;">${escapeHtml(activeEx.name)}</h3>
                <p class="help" style="color:var(--ink-soft);">${escapeHtml(activeEx.cue)}</p>
                <p class="help" style="margin-top:4px;"><b>Target:</b> ${escapeHtml(activeEx.dose)}</p>
                ${renderExerciseMetaChips(activeEx)}
                ${fingerSpecsMarkup(activeEx)}
                ${activeBadges ? `<div class="exercise-badges">${activeBadges}</div>` : ""}
                ${activeEx.rationale ? `<p class="help" style="margin-top:6px;">${icon("spark", 11)} ${escapeHtml(activeEx.rationale)}</p>` : ""}
                ${(() => {
                  const exHist = state.exerciseState?.[activeEx.id];
                  const lastMetric = exHist?.lastAvgReps != null
                    ? `${exHist.lastAvgReps} reps`
                    : exHist?.lastAvgHoldSec != null
                      ? `${exHist.lastAvgHoldSec}s`
                      : null;
                  const lastLoad = exHist?.lastLoadKg != null ? ` @ ${exHist.lastLoadKg} kg` : "";
                  const lastRpe = exHist?.lastAvgRpe != null ? ` · RPE ${exHist.lastAvgRpe}` : "";
                  const lastSummaryHtml = exHist && (lastMetric || exHist.lastAvgRpe != null)
                    ? `<p class="help" style="margin-top:4px;font-size:0.78rem;"><b>Last logged:</b> ${escapeHtml(lastMetric || "Logged")}${escapeHtml(lastLoad)}${escapeHtml(lastRpe)}</p>`
                    : "";
                  const isHoldEx = activeEx.unit === "seconds" || (activeEx.targetHoldSec != null && activeEx.targetReps == null);
                  const defSets = Number(activeEx.targetSets || activeEx.intervals?.sets || 3);
                  const defVal = isHoldEx ? Number(activeEx.targetHoldSec || activeEx.intervals?.workSec || 20) : Number(activeEx.targetReps || 8);
                  const defLoad = activeEx.recommendedLoadKg ?? activeEx.loadKg ?? exHist?.lastLoadKg ?? "";
                  const defRpe = activeEx.targetRpe ?? 7;
                  return `${lastSummaryHtml}
                  <details class="inline-log-drawer" style="margin-top:8px;">
                    <summary class="tiny-btn" style="display:inline-flex;cursor:pointer;">Log Exercise</summary>
                    <div class="inline-log-form" style="display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin-top:8px;">
                      <label class="help" style="display:flex;flex-direction:column;gap:2px;">Sets
                        <input type="number" class="field-input" id="inline-log-sets" min="1" max="12" value="${defSets}" style="width:64px;" />
                      </label>
                      <label class="help" style="display:flex;flex-direction:column;gap:2px;">${isHoldEx ? "Hold (s)" : "Reps"}
                        <input type="number" class="field-input" id="inline-log-val" min="1" max="200" value="${defVal}" style="width:76px;" data-is-hold="${isHoldEx ? "1" : "0"}" />
                      </label>
                      <label class="help" style="display:flex;flex-direction:column;gap:2px;">Load (kg)
                        <input type="number" class="field-input" id="inline-log-load" step="0.5" placeholder="opt" value="${defLoad !== "" && defLoad != null ? escapeHtml(String(defLoad)) : ""}" style="width:76px;" />
                      </label>
                      <label class="help" style="display:flex;flex-direction:column;gap:2px;">RPE
                        <input type="number" class="field-input" id="inline-log-rpe" min="5" max="10" step="0.5" value="${defRpe}" style="width:68px;" />
                      </label>
                      <button type="button" class="tiny-btn primary" data-action="save-inline-exercise-log" data-ex-id="${escapeHtml(activeEx.id)}">Save Exercise Log</button>
                    </div>
                  </details>`;
                })()}
              </div>
              <div class="active-station-actions">
                <button type="button" class="neutral" data-action="open-active-demo">${icon("play", 13)} 3D Demo</button>
                ${
                  hasAlternatives(activeEx)
                    ? `<button type="button" class="neutral" data-action="swap-active">${icon("swap", 14)} Swap</button>`
                    : ""
                }
              </div>
            </div>`
          : ""
      }
    </section>

    ${state.sessions.length === 0 && !quickstartDismissed && !orchestratedToday ? renderQuickStartCard() : ""}

    ${renderCoachHomeCard(session)}

    <section class="customize-drawer" id="customize-drawer" aria-label="Customize training session">
      <div class="customize-ribbon">
        <button
          type="button"
          class="customize-toggle-btn"
          data-action="toggle-customize"
          aria-expanded="${customizeDrawerOpen}"
          aria-controls="customize-drawer-body"
        >
          <span class="customize-toggle-title">${icon("sliders", 15)} Customize Equipment, Duration &amp; Grade</span>
          <span class="micro">${escapeHtml(titleFor[session.planId] || "Plan")} · ${session.minutes}m · ${escapeHtml(gr.label)}</span>
          <span class="customize-chevron" aria-hidden="true">${icon("chevron", 14)}</span>
        </button>
        <button
          type="button"
          class="magic-coach-btn ${customizeDirty ? "is-dirty" : ""}"
          data-action="coach-apply-custom"
          title="Ask AI Coach to tailor your workout using these customized settings"
          ${coachBusy ? "disabled" : ""}
        >
          ${icon("wand", 15)}
          <span>${coachBusy ? "Tailoring…" : customizeDirty ? "Update with AI Coach" : "AI Coach Tailor"}</span>
        </button>
      </div>
      <div class="customize-drawer-body" id="customize-drawer-body" ${customizeDrawerOpen ? "" : "hidden"}>
        <section class="hardware-deck" aria-label="Session controls">
          <div class="deck-top-row">
            <div class="hardware-pills" role="group" aria-label="Training discipline">
              ${plans
                .map(
                  (pl) =>
                    `<button type="button" class="hw-pill ${pl.id === session.planId ? "on" : ""}" aria-pressed="${pl.id === session.planId}" data-plan="${pl.id}">${icon(pl.id, 15)}<span>${titleFor[pl.id]}</span></button>`,
                )
                .join("")}
            </div>
            <div class="hardware-pills" role="group" aria-label="Available equipment">
              ${[{ id: "none", name: "Bodyweight only", short: "BW only" }, ...equipment]
                .map((eq) => {
                  const on = eq.id === "none" ? sessionGearMode === "bodyweight" || !gear.length : sessionGearMode === "equipment" && gear.includes(eq.id);
                  const shortName =
                    eq.short ||
                    eq.name
                      .replace("Beastmaker ", "BM")
                      .replace("Pull-up bar", "Bar")
                      .replace("Resistance band", "Band")
                      .replace("Training bench", "Bench")
                      .replace("Pinch block", "Pinch")
                      .replace("Weight plates", "Plates")
                      .replace("Dumbbells", "DB")
                      .replace("Kettlebells", "KB")
                      .replace("Weighted vest", "Vest")
                      .replace("Pulley + bar", "Pulley")
                      .replace(/Plyo box.*/, "Plyo box");
                  return `<button type="button" class="hw-pill subtle ${on ? "on" : ""}" aria-pressed="${on}" data-gear="${eq.id}" title="${eq.name}">${shortName}</button>`;
                })
                .join("")}
            </div>
          </div>

          ${protocolOrStyleStrip}

          <div class="scrubber-row">
            <div class="scrubber-dial" data-scrubber="minutes">
              <div class="scrubber-head">
                <span class="micro">${icon("clock", 12)} Duration</span>
                <strong class="scrubber-val">${sessionMinutes}<small> min</small></strong>
              </div>
              <div class="scrubber-track" role="slider" tabindex="0" aria-label="Session duration in minutes" aria-valuemin="15" aria-valuemax="90" aria-valuenow="${sessionMinutes}" data-track="minutes">
                ${rulerTicksMarkup(16)}
                <div class="scrubber-fill" style="width:${minPct}%"></div>
                <div class="scrubber-thumb" style="left:${minPct}%"></div>
              </div>
              <div class="scrubber-step-btns">
                <button type="button" class="tiny-btn" data-delta="-5" aria-label="Decrease 5 minutes" ${sessionMinutes <= 15 ? "disabled" : ""}>−5m</button>
                <button type="button" class="tiny-btn" data-delta="5" aria-label="Increase 5 minutes" ${sessionMinutes >= 90 ? "disabled" : ""}>+5m</button>
              </div>
            </div>

            <div class="scrubber-dial" data-scrubber="grade" data-accent="coral">
              <div class="scrubber-head">
                <span class="micro">${icon("fingers", 12)} Climbing Grade <span class="grade-tier-pill" data-tier="${gr.tier}">${gr.tier}</span></span>
                <strong class="scrubber-val">${gr.label}<small> · ${gr.defaultEdgeMm}mm</small></strong>
              </div>
              <div class="scrubber-track" role="slider" tabindex="0" aria-label="Climbing grade 6a to 8c" aria-valuemin="0" aria-valuemax="${climbingGrades.length - 1}" aria-valuenow="${gradeIdx}" aria-valuetext="${gr.label}" data-track="grade">
                ${rulerTicksMarkup(17)}
                <div class="scrubber-fill" style="width:${gradePct}%"></div>
                <div class="scrubber-thumb" style="left:${gradePct}%"></div>
              </div>
              <div class="scrubber-step-btns">
                <button type="button" class="tiny-btn" data-grade-delta="-1" aria-label="Previous grade" ${gradeIdx <= 0 ? "disabled" : ""}>−</button>
                <button type="button" class="tiny-btn" data-action="open-profile" title="Calibrate bodyweight and benchmarks">BW ${bwKg} kg</button>
                <button type="button" class="tiny-btn" data-grade-delta="1" aria-label="Next grade" ${gradeIdx >= climbingGrades.length - 1 ? "disabled" : ""}>+</button>
              </div>
            </div>

            ${(() => {
              const diffPct = ((sessionDifficultyScalePct + 50) / 100) * 100;
              const diffAdj = computeDifficultyScaleAdjustment(sessionDifficultyScalePct, {
                goal: state.profile?.goal || "hypertrophy",
                systemLoads: session.planIntelligence?.systemLoads || null,
              });
              const stimDelta = session.planIntelligence?.predictedStimulusDeltaPct ?? diffAdj.predictedStimulusDeltaPct;
              const fatDelta = session.planIntelligence?.predictedFatigueDeltaPct ?? diffAdj.predictedFatigueDeltaPct;
              const tendonStatus = session.planIntelligence?.systemLoads?.tendon?.status || "optimal";
              const guardrailMsg = session.planIntelligence?.guardrailWarnings?.[0] || diffAdj.guardrailWarning;
              return `<div class="scrubber-dial difficulty-scrubber-dial" data-scrubber="difficulty" data-accent="amber">
                <div class="scrubber-head">
                  <span class="micro">${icon("flame", 12)} Difficulty Scale</span>
                  <strong class="scrubber-val">${sessionDifficultyScalePct >= 0 ? "+" : ""}${sessionDifficultyScalePct}%<small> · ${escapeHtml(effortById(sessionEffort).name)}</small></strong>
                </div>
                <div class="scrubber-track" role="slider" tabindex="0" aria-label="Session difficulty scale from -50% to +50%" aria-valuemin="-50" aria-valuemax="50" aria-valuenow="${sessionDifficultyScalePct}" aria-valuetext="${sessionDifficultyScalePct >= 0 ? "+" : ""}${sessionDifficultyScalePct}% (${escapeHtml(effortById(sessionEffort).name)})" data-track="difficulty">
                  ${rulerTicksMarkup(21)}
                  <div class="scrubber-fill" style="width:${diffPct}%"></div>
                  <div class="scrubber-thumb" style="left:${diffPct}%"></div>
                </div>
                <div class="scrubber-step-btns">
                  <button type="button" class="tiny-btn" data-difficulty-delta="-5" aria-label="Decrease difficulty 5%" ${sessionDifficultyScalePct <= -50 ? "disabled" : ""}>−5%</button>
                  <button type="button" class="tiny-btn" data-difficulty-delta="5" aria-label="Increase difficulty 5%" ${sessionDifficultyScalePct >= 50 ? "disabled" : ""}>+5%</button>
                </div>
                <div class="difficulty-snap-pills" role="group" aria-label="Difficulty snap landmarks">
                  ${DIFFICULTY_SNAP_LANDMARKS.map((lm) => {
                    const active = sessionEffort === lm.effortId || sessionDifficultyScalePct === lm.pct;
                    return `<button type="button" class="hw-pill subtle ${active ? "on" : ""}" aria-pressed="${active}" data-effort="${lm.effortId}" data-snap-pct="${lm.pct}">${escapeHtml(lm.label)} (${lm.pct >= 0 ? "+" : ""}${lm.pct}%)</button>`;
                  }).join("")}
                </div>
                <div class="difficulty-telemetry-readout">
                  <span class="spec-badge">Stimulus ${stimDelta >= 0 ? "+" : ""}${stimDelta}%</span>
                  <span class="spec-badge">Fatigue ${fatDelta >= 0 ? "+" : ""}${fatDelta}%</span>
                  <span class="rationale-badge" data-kind="${tendonStatus === "spike" || guardrailMsg ? "caution" : "progress"}">Tendon ACWR: ${escapeHtml(tendonStatus)}</span>
                </div>
                ${guardrailMsg ? `<p class="help difficulty-guardrail-note">${escapeHtml(guardrailMsg)}</p>` : ""}
              </div>`;
            })()}
          </div>
        </section>

        <section class="live-stage ${showBoardPane ? "" : "single-pane"}" aria-label="Live 3D and Beastmaker Stage">
          <div class="stage-card">
            <div class="stage-card-head">
              <div>
                <span class="micro" style="color:var(--mint-ink);">Live 3D Rig · Station ${activeStationIdx + 1}/${currentStations.length}</span>
                <h3>${escapeHtml(activeEx?.name || "Session ready")}</h3>
              </div>
              <button type="button" class="tiny-btn" data-action="open-active-demo">${icon("play", 10)} Expand</button>
            </div>
            <div id="stage-3d" class="stage-viewport">${activeEx ? demoSVG(activeEx.id) : ""}</div>
          </div>

          ${
            showBoardPane
              ? `<div class="stage-card">
                  <div class="stage-card-head">
                    <div>
                      <span class="micro" style="color:var(--accent-ink);">Interactive Board · Tap any hold</span>
                      <h3>Beastmaker ${boardModel}</h3>
                    </div>
                    <div class="hardware-pills">
                      <button type="button" class="tiny-btn ${boardModel === "1000" ? "on" : ""}" aria-pressed="${boardModel === "1000"}" data-board-view="1000">1000</button>
                      <button type="button" class="tiny-btn ${boardModel === "2000" ? "on" : ""}" aria-pressed="${boardModel === "2000"}" data-board-view="2000">2000</button>
                    </div>
                  </div>
                  <div id="stage-board" class="stage-board-wrap">
                    ${boardGuideSVG(boardModel, activeHoldKey, { interactive: true })}
                  </div>
                  ${renderHoldInspector(boardModel, activeHoldKey, activeEx)}
                </div>`
              : ""
          }
        </section>

        <div style="display:flex;justify-content:flex-end;">
          <a class="neutral" href="#program">${icon("mountain", 14)} Open 5-Week Program Wave ${icon("arrow", 14)}</a>
        </div>
      </div>
    </section>

    ${renderReadinessDrawer(session)}
  </div>${renderFootline()}`;
}

// ============================================================================
// View 2: Program (Mountain-Profile Mesocycle Wave & Athlete Calibration)
// ============================================================================

function profileFormFields(profile, idPrefix = "prof") {
  const goalOpts = TRAINING_GOALS.map(
    (g) =>
      `<option value="${g.id}" ${profile.goal === g.id ? "selected" : ""}>${g.name} — ${g.repRange[0]}–${g.repRange[1]} reps</option>`,
  ).join("");
  const expOpts = EXPERIENCE_TIERS.map(
    (t) =>
      `<option value="${t.id}" ${profile.experience === t.id ? "selected" : ""}>${t.name}</option>`,
  ).join("");
  const planOpts = plans
    .map(
      (p) =>
        `<option value="${p.id}" ${profile.primaryPlan === p.id ? "selected" : ""}>${p.name}</option>`,
    )
    .join("");
  const currentGrade = gradeById(profile.climbingGrade).id;
  const gradeOpts = climbingGrades
    .map(
      (g) =>
        `<option value="${g.id}" ${currentGrade === g.id ? "selected" : ""}>${g.label} · ${g.tier[0].toUpperCase() + g.tier.slice(1)} (${g.defaultEdgeMm} mm · ${g.maxHangPctBw}% BW)</option>`,
    )
    .join("");

  return `
    <div class="form-grid">
      <div class="form-field">
        <label for="${idPrefix}-name">Athlete name (optional)</label>
        <input class="field-input" id="${idPrefix}-name" name="name" type="text" placeholder="e.g. Alex" value="${escapeHtml(profile.name)}" />
      </div>
      <div class="form-field">
        <label for="${idPrefix}-primary">Primary discipline</label>
        <select class="setup-select" id="${idPrefix}-primary" name="primaryPlan">${planOpts}</select>
      </div>
      <div class="form-field">
        <label for="${idPrefix}-grade">Climbing grade (6a–8c finger calibration)</label>
        <select class="setup-select" id="${idPrefix}-grade" name="climbingGrade">${gradeOpts}</select>
      </div>
      <div class="form-field">
        <label for="${idPrefix}-goal">Training goal</label>
        <select class="setup-select" id="${idPrefix}-goal" name="goal">${goalOpts}</select>
      </div>
      <div class="form-field">
        <label for="${idPrefix}-exp">Experience tier</label>
        <select class="setup-select" id="${idPrefix}-exp" name="experience">${expOpts}</select>
      </div>
      <div class="form-field">
        <label for="${idPrefix}-anatomy">Anatomy illustration</label>
        <select class="setup-select" id="${idPrefix}-anatomy" name="anatomySex">
          <option value="male" ${normalizeAnatomySex(profile.anatomySex) === "male" ? "selected" : ""}>Male</option>
          <option value="female" ${normalizeAnatomySex(profile.anatomySex) === "female" ? "selected" : ""}>Female</option>
        </select>
      </div>
      <div class="form-field">
        <label for="${idPrefix}-freq">Weekly training days (2–6)</label>
        <input class="field-input" id="${idPrefix}-freq" name="weeklyFrequency" type="number" min="2" max="6" value="${profile.weeklyFrequency}" />
      </div>
      <div class="form-field">
        <label for="${idPrefix}-mins">Default session minutes</label>
        <input class="field-input" id="${idPrefix}-mins" name="sessionMinutes" type="number" min="15" max="90" step="5" value="${profile.sessionMinutes}" />
      </div>
      <div class="form-field">
        <label for="${idPrefix}-bw">Bodyweight (kg)</label>
        <input class="field-input" id="${idPrefix}-bw" name="bodyweightKg" type="number" min="30" max="200" step="0.5" value="${profile.benchmarks.bodyweightKg}" />
      </div>
      <div class="form-field">
        <label for="${idPrefix}-hang">10 s max hang added load (kg, 20 mm)</label>
        <input class="field-input" id="${idPrefix}-hang" name="maxHang10sAddedKg" type="number" min="-40" max="100" step="0.5" value="${profile.benchmarks.maxHang10sAddedKg}" />
      </div>
      <div class="form-field">
        <label for="${idPrefix}-pull">Strict pull-ups (max reps)</label>
        <input class="field-input" id="${idPrefix}-pull" name="maxPullUps" type="number" min="0" max="50" value="${profile.benchmarks.maxPullUps}" />
      </div>
      <div class="form-field">
        <label for="${idPrefix}-push">Push-ups (max reps)</label>
        <input class="field-input" id="${idPrefix}-push" name="maxPushUps" type="number" min="0" max="100" value="${profile.benchmarks.maxPushUps}" />
      </div>
      <div class="form-field">
        <label for="${idPrefix}-squat">Split squats / leg (max reps)</label>
        <input class="field-input" id="${idPrefix}-squat" name="maxSplitSquats" type="number" min="0" max="50" value="${profile.benchmarks.maxSplitSquats}" />
      </div>
      <div class="form-field">
        <label for="${idPrefix}-plank">Plank hold (seconds)</label>
        <input class="field-input" id="${idPrefix}-plank" name="plankSeconds" type="number" min="10" max="300" step="5" value="${profile.benchmarks.plankSeconds}" />
      </div>

      <div class="form-field full">
        <label>Secondary disciplines</label>
        <div class="chips">
          ${plans
            .map((pl) => {
              const checked = profile.secondaryPlans.includes(pl.id);
              return `<label class="chip ${checked ? "on" : ""}" style="cursor:pointer;"><input type="checkbox" name="secondaryPlans" value="${pl.id}" ${checked ? "checked" : ""} style="margin-right:5px;">${titleFor[pl.id]}</label>`;
            })
            .join("")}
        </div>
      </div>

      <div class="form-field full">
        <label>Available equipment (select all you have)</label>
        <div class="chips">
          <label class="chip ${includeBodyweight || !profile.equipment.length ? "on" : ""}" style="cursor:pointer;"><input type="checkbox" name="includeBodyweight" value="1" ${includeBodyweight || !profile.equipment.length ? "checked" : ""} style="margin-right:5px;">Bodyweight</label>
          ${equipment
            .map((eq) => {
              const checked = profile.equipment.includes(eq.id);
              return `<label class="chip ${checked ? "on" : ""}" style="cursor:pointer;"><input type="checkbox" name="equipment" value="${eq.id}" ${checked ? "checked" : ""} style="margin-right:5px;">${escapeHtml(eq.name)}</label>`;
            })
            .join("")}
        </div>
      </div>

      <div class="form-field full">
        <label>Owned home-gym weights (kg, comma-separated)</label>
        <div class="inventory-grid">
          <label class="inv-field"><span>Plates (e.g. 5, 5, 10, 10, 20)</span><input type="text" name="invPlates" value="${escapeHtml((profile.inventory?.plates || DEFAULT_EQUIPMENT_INVENTORY.plates).join(", "))}"></label>
          <label class="inv-field"><span>Dumbbells per hand (e.g. 5, 10)</span><input type="text" name="invDumbbells" value="${escapeHtml((profile.inventory?.dumbbells || DEFAULT_EQUIPMENT_INVENTORY.dumbbells).join(", "))}"></label>
          <label class="inv-field"><span>Kettlebells (e.g. 6, 12, 20)</span><input type="text" name="invKettlebells" value="${escapeHtml((profile.inventory?.kettlebells || DEFAULT_EQUIPMENT_INVENTORY.kettlebells).join(", "))}"></label>
          <label class="inv-field"><span>Weighted vest (e.g. 6, 7, 8, 9, 10)</span><input type="text" name="invVest" value="${escapeHtml((profile.inventory?.vest || DEFAULT_EQUIPMENT_INVENTORY.vest).join(", "))}"></label>
        </div>
      </div>

      <div class="form-field full">
        <label>Persistent joint / tendon constraints (auto-protected)</label>
        <div class="chips">
          ${BODY_ZONES.map((z) => {
            const checked = profile.constraints.includes(z.id);
            return `<label class="chip ${checked ? "on" : ""}" style="cursor:pointer;"><input type="checkbox" name="constraints" value="${z.id}" ${checked ? "checked" : ""} style="margin-right:5px;">${escapeHtml(z.name)}</label>`;
          }).join("")}
        </div>
      </div>
    </div>`;
}

function saveProfileFromForm(form) {
  const fd = new FormData(form);
  const primaryPlan = String(fd.get("primaryPlan") || state.profile.primaryPlan);
  const secondaryPlans = fd
    .getAll("secondaryPlans")
    .map(String)
    .filter((id) => id !== primaryPlan);
  const constraints = fd.getAll("constraints").map(String);
  const hasEquipmentInputs = Boolean(form.querySelector('input[name="equipment"]'));
  const nextEquip = hasEquipmentInputs ? fd.getAll("equipment").map(String) : state.profile.equipment;
  if (activeBoardView === "1000" && !nextEquip.includes("bm1000")) {
    activeBoardView = nextEquip.includes("bm2000") ? "2000" : null;
  } else if (activeBoardView === "2000" && !nextEquip.includes("bm2000")) {
    activeBoardView = nextEquip.includes("bm1000") ? "1000" : null;
  }
  if (form.querySelector('input[name="includeBodyweight"]')) {
    includeBodyweight = fd.has("includeBodyweight") || !nextEquip.length;
  }

  const parseWeightCsv = (raw, fallback) => {
    const nums = String(raw || "")
      .split(/[\s,;]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    return nums.length ? nums : fallback;
  };
  const nextInventory = form.querySelector('input[name="invPlates"]')
    ? normalizeInventory({
        plates: parseWeightCsv(fd.get("invPlates"), state.profile.inventory?.plates || DEFAULT_EQUIPMENT_INVENTORY.plates),
        dumbbells: parseWeightCsv(fd.get("invDumbbells"), state.profile.inventory?.dumbbells || DEFAULT_EQUIPMENT_INVENTORY.dumbbells),
        kettlebells: parseWeightCsv(fd.get("invKettlebells"), state.profile.inventory?.kettlebells || DEFAULT_EQUIPMENT_INVENTORY.kettlebells),
        vest: parseWeightCsv(fd.get("invVest"), state.profile.inventory?.vest || DEFAULT_EQUIPMENT_INVENTORY.vest),
      })
    : normalizeInventory(state.profile.inventory);

  const updated = createDefaultProfile({
    ...state.profile,
    name: String(fd.get("name") || "").trim(),
    plan: primaryPlan,
    primaryPlan,
    secondaryPlans,
    goal: String(fd.get("goal") || state.profile.goal),
    experience: String(fd.get("experience") || state.profile.experience),
    climbingGrade: String(fd.get("climbingGrade") || state.profile.climbingGrade || "7a"),
    anatomySex: normalizeAnatomySex(fd.get("anatomySex") || state.profile.anatomySex),
    weeklyFrequency: Number(fd.get("weeklyFrequency") || state.profile.weeklyFrequency),
    minutes: Number(fd.get("sessionMinutes") || state.profile.sessionMinutes),
    sessionMinutes: Number(fd.get("sessionMinutes") || state.profile.sessionMinutes),
    equipment: nextEquip,
    inventory: nextInventory,
    constraints,
    benchmarks: {
      bodyweightKg: Number(fd.get("bodyweightKg")),
      maxHang10sAddedKg: Number(fd.get("maxHang10sAddedKg")),
      maxPullUps: Number(fd.get("maxPullUps")),
      maxPushUps: Number(fd.get("maxPushUps")),
      maxSplitSquats: Number(fd.get("maxSplitSquats")),
      plankSeconds: Number(fd.get("plankSeconds")),
    },
    calibrated: true,
    updatedAt: Date.now(),
  });

  const prevExperience = state.profile.experience;
  state = {
    ...state,
    profile: updated,
    mesocycle: generateMesocycle(updated, state.sessions, Date.now()),
  };
  sessionPlanId = updated.primaryPlan;
  sessionMinutes = updated.sessionMinutes;
  if (updated.experience !== prevExperience) {
    setEffortAndSyncScale(
      EXPERIENCE_TIERS.find((t) => t.id === updated.experience)?.defaultEffort ??
        sessionEffort,
    );
  }
  if (hasEquipmentInputs) {
    sessionEquipment = [...updated.equipment];
    sessionGearMode = sessionEquipment.length ? "equipment" : "bodyweight";
  }
  selectedWeek = state.mesocycle.currentWeek;
  activeStationIdx = -1;
  manualSwaps = {};
  coachStationOverrides = {};
  coachAddedExercises = [];
  persistState();
  notice("Profile calibrated & 5-week wave regenerated.");
}

function renderProgramView() {
  syncMesocycleWeekIfNeeded();
  const session = getAdaptiveSession();
  updateHeaderTelemetry(session);
  const meso = state.mesocycle;
  const activeWeekIdx = Math.max(0, Math.min(meso.weeks.length - 1, selectedWeek - 1));
  const rawWeekObj = meso.weeks[activeWeekIdx];
  const weekNum = Number.isInteger(Number(rawWeekObj.week)) ? Number(rawWeekObj.week) : activeWeekIdx + 1;
  const materialized = materializePlannedMicrocycle(state, {
    weekNumber: weekNum,
    difficultyScalePct: sessionDifficultyScalePct,
    checkIn,
    crossAppContext: syncBridge?.getCachedCrossApp?.() || null,
  });
  const weekObj = materialized?.week || rawWeekObj;
  const todayDayIdx = (new Date().getDay() + 6) % 7;
  const muscleStatus = materialized?.muscleVolumeStatus || {};
  const activeMuscles = Object.values(muscleStatus)
    .filter((m) => m.completedSets > 0 || m.plannedSets > 0)
    .sort((a, b) => b.projectedSets - a.projectedSets)
    .slice(0, 10);
  const methods = Object.values(SCIENTIFIC_METHODS_REGISTRY);

  return (
    intro(
      "Periodized training wave",
      escapeHtml(meso.name),
      "Click any week on the mountain profile to inspect its load wave, Beastmaker tendon spacing, and daily schedule.",
      `<button type="button" class="ghost-btn" data-action="regen-wave">${icon("refresh", 14)} New wave</button>`,
    ) +
    renderCoachPlanBanner() +
    `<section class="panel wave-stage-panel">
      <div class="panel-head">
        <span class="micro">${icon("mountain", 14)} 5-Week Load & Intensity Profile</span>
        <div class="demand-strip">
          <span class="spec-badge">Grade ${escapeHtml(state.profile.climbingGrade || "7a")} · BW ${state.profile.benchmarks.bodyweightKg} kg</span>
          ${
            session.demand
              ? `<span class="demand-badge" data-band="${escapeHtml(session.demand.demandBand)}">${icon("flame", 11)} Today Sweat ${session.demand.sweatScore}/100</span>`
              : ""
          }
          <span class="spec-badge">Active: Week 0${meso.currentWeek}</span>
        </div>
      </div>
      <div class="mountain-wave-wrap">${mesocycleWaveSVG(meso.weeks, weekNum)}</div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <div>
          <span class="micro">Week 0${weekNum} · ${escapeHtml(weekObj.phaseName)}${weekObj.weekStartIso && weekObj.weekEndIso ? ` · ${escapeHtml(weekObj.weekStartIso)} – ${escapeHtml(weekObj.weekEndIso)}` : ""}</span>
          <h2 style="margin-top:4px;">Weekly training schedule</h2>
          <p class="help" style="margin-top:4px;">${escapeHtml(weekObj.focusNote)}</p>
        </div>
        ${
          weekNum !== meso.currentWeek
            ? `<button type="button" class="neutral" data-action="set-active-week" data-week="${weekNum}">Set as active week</button>`
            : `<span class="rationale-badge" data-kind="progress">${icon("check", 12)} Active week</span>`
        }
      </div>

      <div class="week-schedule">
        ${weekObj.days
          .map((d, idx) => {
            const dayIdxNum = Number.isInteger(Number(d.dayIndex)) ? Number(d.dayIndex) : idx;
            const isToday = weekNum === meso.currentWeek && dayIdxNum === todayDayIdx;
            const isDone = Boolean(d.completedSessionId);
            const schedEntry = d.date ? state.orchestratedSchedule?.[d.date] : null;
            const isCoachPlanned = (schedEntry && isActiveScheduleEntry(schedEntry)) || Boolean(d.origin || d.orchestratedBy);
            const isLocalPlanned = (schedEntry?.origin || d.origin) === "athlete" || (schedEntry?.orchestratedBy || d.orchestratedBy) === "athlete";
            const minsRaw = d.minutes != null && d.minutes !== "" ? Number(d.minutes) : NaN;
            const minsVal = Number.isFinite(minsRaw) && minsRaw > 0 ? Math.round(minsRaw) : null;
            const schedExercises = Array.isArray(schedEntry?.exercises) && schedEntry.exercises.length > 0
              ? schedEntry.exercises.slice(0, 3).map((ex) => escapeHtml(String(ex))).join(" · ")
              : "";
            const effortLabel = schedEntry?.effortId ? ` · ${escapeHtml(String(schedEntry.effortId))}` : "";
            return `<div class="sched-day ${d.isRest ? "is-rest" : ""} ${isToday ? "is-today" : ""} ${isDone ? "is-done" : ""} ${isCoachPlanned ? "is-sztab" : ""}">
              <div class="sched-day-head">
                <span>${escapeHtml(d.dayLabel)}${isToday ? " · Today" : ""}${isCoachPlanned ? ` <span class="spec-badge coach-plan-badge">${isLocalPlanned ? "Local" : "MCP"}</span>` : ""}</span>
                ${isDone ? icon("checkCircle", 14) : d.isRest ? icon("leaf", 13) : icon(d.planId, 14)}
              </div>
              <h4>${escapeHtml(d.title)}</h4>
              <p class="help">${escapeHtml(d.focus)}${minsVal !== null ? ` · ${minsVal} min` : ""}${effortLabel}</p>
              ${schedExercises ? `<p class="help" style="font-size:0.74rem;margin-top:2px;">${schedExercises}</p>` : ""}
              ${(() => {
                const dayMuscles = Array.isArray(d.targetMuscles)
                  ? d.targetMuscles
                  : [...(d.targetMuscles?.primary || [])];
                return !d.isRest && (d.averageDifficulty != null || dayMuscles.length)
                  ? `<div class="sched-day-meta">
                      ${d.averageDifficulty != null ? `<span class="meta-diff-pill">Diff ${d.averageDifficulty}/10</span>` : ""}
                      ${dayMuscles.slice(0, 3).map((m) => `<span class="muscle-chip primary">${escapeHtml(formatMuscleLabel(m))}</span>`).join("")}
                    </div>`
                  : "";
              })()}
              ${
                !d.isRest
                  ? `<button type="button" class="tiny-btn" data-load-day="${weekNum}:${dayIdxNum}" ${d.date ? `data-load-date="${escapeHtml(d.date)}"` : ""}>${isDone ? "Repeat" : "Load in Today"} ${icon("chevronRight", 12)}</button>`
                  : ""
              }
            </div>`;
          })
          .join("")}
      </div>
    </section>

    <section class="panel muscle-volume-panel" aria-label="Weekly fractional-set muscle volume">
      <div class="panel-head">
        <div>
          <span class="micro">Fractional Sets (1.0x Primary · 0.5x Secondary)</span>
          <h2 style="margin-top:4px;">Muscle Volume vs MEV / MAV / MRV</h2>
        </div>
        <span class="spec-badge">Week 0${weekNum}</span>
      </div>
      <div class="muscle-volume-grid">
        ${
          activeMuscles.length
            ? activeMuscles
                .map((m) => {
                  const maxScale = Math.max(1, m.mrv * 1.15);
                  const compPct = Math.min(100, Math.round((m.completedSets / maxScale) * 100));
                  const planPct = Math.min(100 - compPct, Math.round((m.plannedSets / maxScale) * 100));
                  const mevPct = Math.min(100, Math.round((m.mev / maxScale) * 100));
                  const mrvPct = Math.min(100, Math.round((m.mrv / maxScale) * 100));
                  return `<div class="muscle-vol-row" data-muscle="${escapeHtml(m.id)}">
                    <div class="muscle-vol-head">
                      <b>${escapeHtml(m.label)}</b>
                      <span class="micro">${m.completedSets} done + ${m.plannedSets} plan = <b>${m.projectedSets}</b> sets · MEV ${m.mev} / MAV ${m.mav[0]}–${m.mav[1]} / MRV ${m.mrv}</span>
                    </div>
                    <div class="muscle-vol-track" role="img" aria-label="${escapeHtml(m.label)} ${m.projectedSets} of ${m.mrv} MRV sets">
                      <div class="muscle-vol-fill completed" style="width:${compPct}%"></div>
                      <div class="muscle-vol-fill planned" style="left:${compPct}%;width:${planPct}%"></div>
                      <span class="muscle-vol-marker mev" style="left:${mevPct}%" title="MEV ${m.mev}"></span>
                      <span class="muscle-vol-marker mrv" style="left:${mrvPct}%" title="MRV ${m.mrv}"></span>
                    </div>
                  </div>`;
                })
                .join("")
            : `<p class="help">Complete or plan a session to populate weekly fractional-set muscle volume.</p>`
        }
      </div>
    </section>

    <section class="panel scientific-methods-panel" aria-label="Cited scientific methods">
      <div class="panel-head">
        <div>
          <span class="micro">Evidence-Based Periodization &amp; Autoregulation</span>
          <h2 style="margin-top:4px;">Scientific Methods</h2>
        </div>
      </div>
      <div class="scientific-methods-grid">
        ${methods
          .map(
            (meth) => `<article class="science-method-card">
              <b>${escapeHtml(meth.name)}</b>
              <p class="help">${escapeHtml(meth.summary)}</p>
              <div class="science-method-cites">
                ${(meth.citationIds || []).map((cid) => `<span class="spec-badge">${escapeHtml(cid)}</span>`).join("")}
              </div>
            </article>`,
          )
          .join("")}
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <div>
          <span class="micro">Athlete Profile & Calibration</span>
          <h2 style="margin-top:4px;">Benchmarks, Grade & Constraints</h2>
        </div>
      </div>
      <form id="program-profile-form">
        ${profileFormFields(state.profile, "prog")}
        <div class="dialog-actions">
          <button type="submit" class="primary">${icon("check", 14)} Save profile & update wave</button>
        </div>
      </form>
    </section>` +
    renderFootline()
  );
}

// ============================================================================
// View 3: Progress Studio (Grip-Balance Radar + Interactive SVG Charts)
// ============================================================================

function renderStrengthChart(trend) {
  if (!trend.length) {
    return `<p class="empty">Complete a session with logged sets to plot your strength index trend.</p>`;
  }
  const w = 460;
  const h = 168;
  const pad = { l: 34, r: 16, t: 16, b: 26 };
  const vals = trend.map((d) => d.index);
  const min = Math.max(0, Math.min(...vals) - 6);
  const max = Math.max(...vals) + 6;
  const span = Math.max(1, max - min);
  const xAt = (i) =>
    pad.l + (trend.length === 1 ? (w - pad.l - pad.r) / 2 : (i / (trend.length - 1)) * (w - pad.l - pad.r));
  const yAt = (v) => h - pad.b - ((v - min) / span) * (h - pad.t - pad.b);

  const pts = trend.map((d, i) => `${xAt(i).toFixed(1)},${yAt(d.index).toFixed(1)}`).join(" ");
  const gridTicks = [min, Math.round((min + max) / 2), max];

  return `<svg class="svg-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Strength index trend">
    ${gridTicks
      .map((t) => {
        const y = yAt(t).toFixed(1);
        return `<line class="grid-line" x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}"/><text class="axis-label" x="4" y="${Number(y) + 3}">${t}</text>`;
      })
      .join("")}
    ${trend.length > 1 ? `<polyline class="trend-line" points="${pts}"/>` : ""}
    ${trend
      .map((d, i) => {
        const x = xAt(i).toFixed(1);
        const y = yAt(d.index).toFixed(1);
        const showLabel = trend.length <= 8 || i % Math.ceil(trend.length / 6) === 0 || i === trend.length - 1;
        return `<circle class="data-dot" cx="${x}" cy="${y}" r="4.5"><title>${d.label}: Index ${d.index}${d.e1rmAvg ? ` · Avg e1RM ${d.e1rmAvg} kg` : ""}</title></circle>${
          showLabel ? `<text class="axis-label" x="${x}" y="${h - 6}" text-anchor="middle">${d.label}</text>` : ""
        }`;
      })
      .join("")}
  </svg>`;
}

function renderVolumeChart(weeklyVolume) {
  const w = 460;
  const h = 168;
  const pad = { l: 34, r: 12, t: 16, b: 26 };
  const maxMin = Math.max(30, ...weeklyVolume.map((x) => x.minutes));
  const barW = (w - pad.l - pad.r) / weeklyVolume.length;

  return `<svg class="svg-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Weekly training minutes">
    ${[0, Math.round(maxMin / 2), maxMin]
      .map((t) => {
        const y = (h - pad.b - (t / maxMin) * (h - pad.t - pad.b)).toFixed(1);
        return `<line class="grid-line" x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}"/><text class="axis-label" x="4" y="${Number(y) + 3}">${t}m</text>`;
      })
      .join("")}
    ${weeklyVolume
      .map((wk, i) => {
        const bh = Math.max(2, (wk.minutes / maxMin) * (h - pad.t - pad.b));
        const x = pad.l + i * barW + barW * 0.18;
        const y = h - pad.b - bh;
        const bw = barW * 0.64;
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="5" fill="var(--mint)" opacity="${wk.minutes ? "0.85" : "0.18"}"><title>Week of ${wk.weekLabel}: ${wk.minutes} min · ${wk.sessions} sessions</title></rect>
          <text class="axis-label" x="${(x + bw / 2).toFixed(1)}" y="${h - 6}" text-anchor="middle">${wk.weekLabel}</text>`;
      })
      .join("")}
  </svg>`;
}

function renderConsistencyHeatmap() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const cells = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = d.toDateString();
    const count = state.sessions.filter((s) => new Date(s.date).toDateString() === key).length;
    const mins = Math.round(
      state.sessions
        .filter((s) => new Date(s.date).toDateString() === key)
        .reduce((sum, s) => sum + (s.seconds || 0), 0) / 60,
    );
    const level = count === 0 ? 0 : mins >= 45 || count >= 2 ? 3 : mins >= 25 ? 2 : 1;
    cells.push(
      `<div class="heat-cell" data-level="${level}" title="${fmtDate(d, { month: "short", day: "numeric" })}: ${count} session${count === 1 ? "" : "s"} (${mins} min)"></div>`,
    );
  }
  return `<div class="heatmap-grid" aria-label="28-day consistency heatmap">${cells.join("")}</div>`;
}

function renderProgressView() {
  const session = getAdaptiveSession();
  updateHeaderTelemetry(session);
  const dash = computeDashboardStats(state, { timeframe: progressTimeframe });
  const k = dash.kpis;
  const analytics = dash.fullAnalytics;
  const rec = analytics.recoveryStatus;
  const sweat = analytics.sweatSummary || {};
  const gripAxes = analytics.gripProfile?.axes || [];
  const digest = progressDigest || buildLocalProgressDigest(state, progressTimeframe);

  const deltaText = (val, unit) => {
    if (val == null) return "All logged history";
    if (val === 0) return `Same as prior ${progressTimeframe}`;
    return `${val > 0 ? "+" : ""}${val} ${unit} vs prior ${progressTimeframe}`;
  };

  const strengthText =
    k.strengthDeltaPct != null
      ? `${k.strengthDeltaPct > 0 ? "+" : ""}${k.strengthDeltaPct}%`
      : k.strengthStatus;

  return `<div class="progress-studio">
    <div class="progress-top-bar">
      <div>
        <span class="kicker">Progress Dashboard</span>
        <h1 id="view-heading" tabindex="-1" style="margin:2px 0 4px;">Your Training Progress</h1>
        <p class="subtitle">${escapeHtml(dash.plainLanguageSummary.headline)}</p>
      </div>
      <div class="timeframe-pills" role="group" aria-label="Progress timeframe">
        ${[
          { id: "7d", label: "7D" },
          { id: "30d", label: "30D" },
          { id: "all", label: "All" },
        ]
          .map(
            (tf) =>
              `<button type="button" class="${progressTimeframe === tf.id ? "on" : ""}" aria-pressed="${progressTimeframe === tf.id}" data-progress-timeframe="${tf.id}">${tf.label}</button>`,
          )
          .join("")}
      </div>
    </div>

    <div class="metrics">
      <div class="metric">
        <span class="micro">Workouts (${progressTimeframe.toUpperCase()})</span>
        <strong>${k.workoutsCount}</strong>
        <span class="metric-sub">${escapeHtml(deltaText(k.workoutsDelta, "workouts"))}</span>
      </div>
      <div class="metric">
        <span class="micro">This Week's Goal</span>
        <strong>${k.sessionsThisWeek}/${k.weeklyGoal}</strong>
        <span class="metric-sub">${k.adherencePct}% of weekly target</span>
      </div>
      <div class="metric">
        <span class="micro">Training Time</span>
        <strong>${k.minutesTotal} min</strong>
        <span class="metric-sub">${escapeHtml(deltaText(k.minutesDelta, "min"))}</span>
      </div>
      <div class="metric">
        <span class="micro">Strength &amp; Streak</span>
        <strong>${escapeHtml(strengthText)}</strong>
        <span class="metric-sub">${k.currentStreakWeeks}w streak · Recovery ${escapeHtml(k.overallRecovery)}</span>
      </div>
    </div>

    <section class="coach-insights-card" aria-label="AI Coach insights">
      <div class="coach-panel-head">
        <div class="coach-title-wrap">
          <span class="coach-avatar">${icon("spark", 17)}</span>
          <div>
            <span class="micro">AI Coach Insights · ${escapeHtml(digest.mode === "deepseek" ? digest.model : "Instant Summary")}</span>
            <h2 style="margin:2px 0 0;font-size:17px;">${escapeHtml(digest.headline)}</h2>
          </div>
        </div>
        <button type="button" class="neutral" data-action="refresh-progress-digest" ${progressDigestBusy ? "disabled" : ""}>
          ${icon("refresh", 14)} ${progressDigestBusy ? "Analyzing…" : coachSettings.apiKey ? "DeepSeek Review" : "Refresh"}
        </button>
      </div>
      <ul class="coach-insights-wins">
        ${digest.wins.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}
      </ul>
      <p class="help" style="color:var(--ink);margin:0;"><b>Next focus:</b> ${escapeHtml(digest.nextFocus)}</p>
    </section>

    <div class="charts-grid">
      <article class="chart-card">
        <div class="chart-head">
          <h3>Last 14 Days Activity</h3>
          <span class="micro">Minutes per day</span>
        </div>
        <div class="daily-bars" aria-label="14-day training minutes">
          ${(() => {
            const maxMin = Math.max(15, ...dash.dailyActivity.map((d) => d.minutes));
            return dash.dailyActivity
              .map((d) => {
                const h = d.minutes > 0 ? Math.max(12, Math.round((d.minutes / maxMin) * 70)) : 4;
                return `<div class="daily-bar-col" title="${d.dateLabel}: ${d.minutes} min">
                  <div class="daily-bar-fill ${d.minutes === 0 ? "empty" : ""}" style="height:${h}px"></div>
                  <span>${escapeHtml(d.label)}</span>
                </div>`;
              })
              .join("");
          })()}
        </div>
      </article>

      <article class="chart-card">
        <div class="chart-head">
          <h3>Strength Trend</h3>
          <span class="micro">${escapeHtml(k.strengthStatus)}</span>
        </div>
        ${renderStrengthChart(analytics.strengthTrend)}
      </article>

      <article class="chart-card">
        <div class="chart-head">
          <h3>Weekly Volume</h3>
          <span class="micro">Minutes / week</span>
        </div>
        ${renderVolumeChart(analytics.weeklyVolume)}
      </article>

      <article class="chart-card">
        <div class="chart-head">
          <h3>Training Focus</h3>
          <span class="micro">${dash.disciplineMix.length} active</span>
        </div>
        ${
          dash.disciplineMix.length
            ? dash.disciplineMix
                .map(
                  (dm) =>
                    `<div class="focus-line"><span>${escapeHtml(planById(dm.plan).name)}</span><b>${dm.sessions} (${dm.pct}%)</b></div><div class="focus-bar"><i style="width:${dm.pct}%"></i></div>`,
                )
                .join("")
            : `<p class="help">Complete your first workout to see how your training is balanced.</p>`
        }
      </article>
    </div>

    ${(() => {
      const msl = analytics.multiSystemLoad;
      const cap = analytics.capacityEstimates;
      const sysList = msl
        ? [
            { key: "muscular", label: "Muscular System", data: msl.muscular },
            { key: "cns", label: "Central Nervous (CNS)", data: msl.cns },
            { key: "tendon", label: "Tendon & Pulley", data: msl.tendon },
          ]
        : [];
      const liftEntries = Object.entries(cap?.lifts || {}).slice(0, 4);
      const fingerCap = cap?.finger;
      return `${
        msl
          ? `<section class="science-progress-section" aria-label="Multi-system Banister and EWMA ACWR readiness">
              <div class="section-title">
                <h2>Multi-System Readiness (Banister &amp; EWMA ACWR)</h2>
                <span class="micro">Foster Monotony ${msl.foster?.monotony ?? 0} · Strain ${msl.foster?.strain ?? 0}</span>
              </div>
              <div class="multisystem-grid">
                ${sysList
                  .map(
                    ({ key, label, data }) => `<article class="chart-card multisystem-card" data-system="${key}">
                      <div class="chart-head">
                        <h3>${escapeHtml(label)}</h3>
                        <span class="rationale-badge" data-kind="${data?.status === "spike" ? "caution" : data?.status === "caution" ? "target" : "progress"}">${escapeHtml(data?.status || "optimal")}</span>
                      </div>
                      <div class="multisystem-stats">
                        <span>CTL <b>${data?.ctl ?? 0}</b></span>
                        <span>ATL <b>${data?.atl ?? 0}</b></span>
                        <span>TSB <b>${data?.tsb ?? 0}</b></span>
                        <span>ACWR <b>${data?.ewmaAcwr ?? 0}</b></span>
                      </div>
                    </article>`,
                  )
                  .join("")}
              </div>
            </section>`
          : ""
      }
      ${
        cap
          ? `<section class="science-progress-section" aria-label="State-space capacity estimates">
              <div class="section-title">
                <h2>State-Space Capacity (Kalman e1RM &amp; Critical Force)</h2>
                <span class="micro">Bayesian uncertainty ±SD</span>
              </div>
              <div class="capacity-grid">
                ${
                  fingerCap
                    ? `<article class="chart-card capacity-card" data-capacity="finger">
                        <div class="chart-head">
                          <h3>Finger Flexor Critical Force</h3>
                          <span class="micro">${fingerCap.trend28dPct >= 0 ? "+" : ""}${fingerCap.trend28dPct}% / 28d</span>
                        </div>
                        <div class="capacity-primary-val">${fingerCap.criticalForcePctBw}% BW <small>(±${fingerCap.sd}%)</small></div>
                        <p class="help">Max Hang 20mm: <b>${fingerCap.maxHang20mmPctBw}% BW</b> · W′: <b>${fingerCap.wPrimeJ} J</b></p>
                      </article>`
                    : ""
                }
                ${liftEntries
                  .map(
                    ([exId, est]) => `<article class="chart-card capacity-card" data-capacity="${escapeHtml(exId)}">
                      <div class="chart-head">
                        <h3>${escapeHtml(getExerciseById(exId)?.name || exId)}</h3>
                        <span class="micro">${est.trend28dKg >= 0 ? "+" : ""}${est.trend28dKg} kg / 28d</span>
                      </div>
                      <div class="capacity-primary-val">${est.e1rmKg} kg e1RM <small>(±${est.sd} kg)</small></div>
                      <p class="help">${est.sampleCount} logged sample${est.sampleCount === 1 ? "" : "s"}</p>
                    </article>`,
                  )
                  .join("")}
              </div>
            </section>`
          : ""
      }`;
    })()}

    ${
      analytics.prWall.length
        ? (() => {
            const totalPrs = analytics.prWall.length;
            const hasMorePrs = totalPrs > PR_WALL_PREVIEW_COUNT;
            const visiblePrs = showAllPrs ? analytics.prWall : analytics.prWall.slice(0, PR_WALL_PREVIEW_COUNT);
            return `<section>
            <div class="section-title">
              <h2>Personal Records Wall</h2>
              <div class="pr-wall-head-actions">
                <span>${icon("trophy", 14)} ${
                  hasMorePrs && !showAllPrs
                    ? `${visiblePrs.length} of ${totalPrs} tracked`
                    : `${totalPrs} tracked`
                }</span>
                ${
                  hasMorePrs
                    ? `<button type="button" class="tiny-btn" data-action="toggle-all-prs" aria-expanded="${showAllPrs}">${
                        showAllPrs ? `Show top ${PR_WALL_PREVIEW_COUNT}` : `Show all (${totalPrs})`
                      }</button>`
                    : ""
                }
              </div>
            </div>
            <div class="pr-wall">
              ${visiblePrs
                .map(
                  (pr) => `<div class="pr-card">
                    <span class="micro">${icon("trophy", 12)} ${escapeHtml(pr.exerciseName)}</span>
                    <strong>${escapeHtml(pr.label)}</strong>
                    <span class="help">${fmtDate(pr.date, { month: "short", day: "numeric", year: "numeric" })}</span>
                  </div>`,
                )
                .join("")}
            </div>
          </section>`;
          })()
        : ""
    }

    <section class="panel">
      <div class="panel-head"><h2>Session history</h2><span class="micro">${dash.recentSessions.length} shown</span></div>
      ${
        dash.recentSessions.length
          ? dash.recentSessions
              .map((x) => {
                const setsCount = (Array.isArray(x.exercises) ? x.exercises : []).reduce(
                  (n, ex) => n + (Array.isArray(ex?.sets) ? ex.sets.length : 0),
                  0,
                );
                const meta = [
                  fmtDate(x.date, { year: "numeric", month: "short", day: "numeric" }),
                  x.sessionRpe != null ? `RPE ${x.sessionRpe}` : null,
                  setsCount ? `${setsCount} sets` : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return `<div class="recent">
                  <div>
                    <b>${escapeHtml(planById(x.plan).name)}</b>
                    <small>${escapeHtml(meta)}</small>
                    ${x.notes ? `<small style="color:var(--ink-soft);">“${escapeHtml(x.notes)}”</small>` : ""}
                  </div>
                  <span class="time-tag">${fmtDuration(Math.floor(x.seconds))}</span>
                </div>`;
              })
              .join("")
          : `<p class="empty">No completed workouts in this range yet.</p><a class="neutral" href="#today">Start on Coach Tab ${icon("arrow", 15)}</a>`
      }
    </section>

    <details class="advanced-lab-drawer">
      <summary>
        <span>${icon("radar", 15)} Advanced Climbing &amp; Lab Metrics (Grip Radar, Conditioning, Autoregulation &amp; Backup)</span>
        <span class="micro">Expand</span>
      </summary>
      <div class="advanced-lab-body">
        <section class="panel sweat-panel">
          <div class="panel-head">
            <h3>${icon("flame", 16)} Sweat &amp; Conditioning Demand</h3>
            <span class="micro">${sweat.benchmarkPRs?.length || 0} benchmark PRs</span>
          </div>
          <div class="sweat-grid">
            <div class="sweat-stat">
              <span class="micro">Avg Sweat Score</span>
              <strong>${sweat.avgSweatScore != null ? `${sweat.avgSweatScore}/100` : "—"}</strong>
              <span class="help">Peak ${sweat.peakSweatScore != null ? `${sweat.peakSweatScore}/100` : "—"}</span>
            </div>
            <div class="sweat-stat">
              <span class="micro">Work Density</span>
              <strong>${sweat.avgWorkDensity != null ? `${sweat.avgWorkDensity}` : "—"}</strong>
              <span class="help">Weighted pts / min</span>
            </div>
            <div class="sweat-stat">
              <span class="micro">Conditioning (7d)</span>
              <strong>${sweat.conditioningSessions7d ?? 0}</strong>
              <span class="help">${sweat.conditioningMinutes7d ?? 0} min this week</span>
            </div>
            <div class="sweat-stat">
              <span class="micro">Tendon Guardrail</span>
              <strong>${rec.fingerSessionsLast7d}/${rec.fingerCap}</strong>
              <span class="help">Finger sessions (7d cap)</span>
            </div>
          </div>
        </section>

        ${
          analytics.nextAdaptationPreview.length
            ? `<section class="panel">
                <div class="adaptation-diff">
                  <div class="adaptation-head">${icon("spark", 16)}<span>Active autoregulation for your next sessions</span></div>
                  ${analytics.nextAdaptationPreview
                    .map(
                      (item) => `<div class="diff-row">
                        <div><b>${escapeHtml(item.exerciseName)}</b><div class="help">${escapeHtml(item.reason)}</div></div>
                        <span class="diff-arrow">${escapeHtml(item.summary)}</span>
                      </div>`,
                    )
                    .join("")}
                </div>
              </section>`
            : ""
        }

        <div class="charts-grid">
          <article class="chart-card">
            <div class="chart-head">
              <h3>${icon("radar", 16)} 5-Axis Grip-Balance Radar</h3>
              <span class="micro">Grade ${escapeHtml(state.profile.climbingGrade || "7a")}</span>
            </div>
            <div class="radar-wrap">${gripRadarSVG(gripAxes)}</div>
            <div class="finger-specs" style="justify-content:center;margin-top:8px;">
              ${gripAxes.map((ax) => `<span class="spec-badge">${escapeHtml(ax.label)}: ${ax.score}</span>`).join("")}
            </div>
          </article>

          <article class="chart-card">
            <div class="chart-head">
              <h3>28-Day Consistency Heatmap</h3>
              <span class="micro">${analytics.patternBalance.length} patterns</span>
            </div>
            ${renderConsistencyHeatmap()}
          </article>
        </div>

        <section class="panel">
          <div class="data-tools">
            <div>
              <h3>5-Week Program &amp; Local Backup</h3>
              <p class="help">All training history stays on this device (API keys are excluded from backups).</p>
            </div>
            <div class="data-tools-actions">
              <a class="neutral" href="#program">${icon("mountain", 14)} 5-Week Program</a>
              <button type="button" class="neutral" data-action="export-backup">${icon("download", 14)} Export JSON</button>
              <label class="neutral" style="cursor:pointer;">
                ${icon("upload", 14)} Import JSON
                <input type="file" id="import-backup-input" accept="application/json,.json" class="sr" />
              </label>
            </div>
          </div>
        </section>
      </div>
    </details>
  </div>${renderFootline()}`;
}

// ============================================================================
// View 4: Exercise Library (Strictly Deduplicated by ID)
// ============================================================================

const libraryCache = new Map();
function libraryItems() {
  const key = `${libraryPlan}/${libraryBlock}`;
  if (libraryCache.has(key)) return libraryCache.get(key);
  const items = new Map();
  for (const p of plans.filter((p) => libraryPlan === "all" || p.id === libraryPlan)) {
    for (const g of [[], ...equipment.map((e) => [e.id]), equipment.map((e) => e.id)]) {
      for (const { id: variant } of sessionVariants) {
        for (const level of [
          "standard",
          ...effortLevels.filter((l) => l.id !== "standard").map((l) => l.id),
        ]) {
          for (const workout of p.id === "fingers" ? fingerWorkouts.map(({ id }) => id) : [undefined]) {
            const sampleGrades = p.id === "fingers" ? ["6b", "7b", "8b"] : [undefined];
            for (const grade of sampleGrades) {
              for (const [i, b] of buildSession(p.id, 90, g, "steps", variant, level, workout, grade).entries()) {
                if (libraryBlock !== "all" && blockLabels[i] !== libraryBlock) continue;
                for (const e of b.exercises) {
                  const k = e.id;
                  const existing = items.get(k);
                  if (!existing) {
                    items.set(k, {
                      ...e,
                      plan: p.id,
                      plans: new Set([p.id]),
                      gears: new Set(e.gear ? [e.gear] : []),
                      blocks: new Set([blockLabels[i]]),
                      exampleEffort: level,
                      workout,
                      block: blockLabels[i],
                    });
                  } else {
                    existing.plans.add(p.id);
                    if (e.gear) existing.gears.add(e.gear);
                    existing.blocks.add(blockLabels[i]);
                    if (!existing.boardHoldKey && e.boardHoldKey) existing.boardHoldKey = e.boardHoldKey;
                    if (!existing.holdName && e.holdName) existing.holdName = e.holdName;
                    if (!existing.gripType && e.gripType) existing.gripType = e.gripType;
                    if (!existing.edgeMm && e.edgeMm) existing.edgeMm = e.edgeMm;
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  if (libraryPlan === "all") {
    for (const e of getExerciseCatalog()) {
      if (items.has(e.id)) continue;
      const blockLabel = e.primaryStimulus === "mobility_skill" ? blockLabels[0] : blockLabels[1];
      if (libraryBlock !== "all" && blockLabel !== libraryBlock) continue;
      const prim = e.primaryMuscles || [];
      const fallbackPlan =
        prim.includes("forearm_extensors_pronators") || prim.includes("forearm_flexors")
          ? "climb"
          : e.bodyRegion === "lower" ||
              e.primaryStimulus === "plyometric_reactive" ||
              prim.includes("calves_achilles") ||
              prim.includes("tibialis_foot")
            ? "run"
            : "cali";
      items.set(e.id, {
        ...e,
        dose: e.dose || getExercisePrescription(e.id)?.dose || "",
        plan: fallbackPlan,
        plans: new Set(),
        gears: new Set(e.gear ? [e.gear] : []),
        blocks: new Set([blockLabel]),
        exampleEffort: "standard",
        block: blockLabel,
      });
    }
  }
  const result = [...items.values()]
    .map((item) => {
      const gearArr = [...item.gears];
      const has1000 = gearArr.includes("Beastmaker 1000");
      const has2000 = gearArr.includes("Beastmaker 2000");
      const mergedGear =
        has1000 && has2000
          ? "Beastmaker 1000 / 2000"
          : gearArr.join(" / ") || item.gear;
      return {
        ...item,
        gear: mergedGear,
        block: [...item.blocks].join(" · "),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  libraryCache.set(key, result);
  return result;
}

function matchesDifficultyBand(diff, band) {
  if (!band || band === "all") return true;
  const d = Number(diff) || 4;
  if (band === "1-3") return d >= 1 && d <= 3;
  if (band === "4-6") return d >= 4 && d <= 6;
  if (band === "7-8") return d >= 7 && d <= 8;
  if (band === "9-10") return d >= 9 && d <= 10;
  return true;
}

function getActiveLibraryMuscles() {
  return libraryMuscles.length
    ? libraryMuscles
    : libraryMuscle !== "all"
      ? [libraryMuscle]
      : [];
}

function getLibraryBaseExercises() {
  const q = query.trim().toLowerCase();
  return libraryItems().filter((e) => {
    const meta = getExerciseMetadata(e.id);
    if (libraryTier !== "all" && meta?.tier !== libraryTier) return false;
    if (!matchesDifficultyBand(meta?.difficulty, libraryDifficulty)) return false;
    if (libraryStimulus !== "all" && meta?.primaryStimulus !== libraryStimulus) return false;
    if (!q) return true;
    return `${e.name} ${e.gear} ${e.holdName || ""} ${e.gripType || ""} ${e.cue || ""}`
      .toLowerCase()
      .includes(q);
  });
}

function getLibraryMuscleCounts() {
  const counts = Object.fromEntries(
    CANONICAL_MUSCLE_IDS.map((m) => [m, { total: 0, primary: 0, secondary: 0 }]),
  );
  for (const e of getLibraryBaseExercises()) {
    const meta = getExerciseMetadata(e.id);
    const prim = new Set(meta?.primaryMuscles || []);
    const sec = new Set(meta?.secondaryMuscles || []);
    for (const m of prim) {
      if (m in counts) {
        counts[m].primary += 1;
        counts[m].total += 1;
      }
    }
    for (const m of sec) {
      if (m in counts && !prim.has(m)) {
        counts[m].secondary += 1;
        counts[m].total += 1;
      }
    }
  }
  return counts;
}

function formatAnatomyReadoutMarkup(hoveredMuscleId = null, selected = getActiveLibraryMuscles(), counts = getLibraryMuscleCounts()) {
  if (hoveredMuscleId && hoveredMuscleId in counts) {
    const c = counts[hoveredMuscleId];
    const isSel = selected.includes(hoveredMuscleId);
    const fullName = formatMuscleLabel(hoveredMuscleId);
    const breakdown =
      libraryMuscleRole === "primary"
        ? `<b class="is-primary">${c.primary} primary</b> <span class="anatomy-readout-muted">(${c.secondary} sec)</span>`
        : `<b class="is-primary">${c.primary} primary</b> · <span>${c.secondary} secondary</span>`;
    return `<span class="anatomy-readout-name">${escapeHtml(fullName)}${isSel ? ' <em class="anatomy-readout-tag">Active</em>' : ""}</span><span class="anatomy-readout-counts">${breakdown}</span>`;
  }
  if (selected.length > 0) {
    let primMatches = 0;
    let secOnlyMatches = 0;
    for (const e of shownExercises) {
      const meta = getExerciseMetadata(e.id);
      const prim = meta?.primaryMuscles || [];
      if (selected.some((m) => prim.includes(m))) primMatches += 1;
      else secOnlyMatches += 1;
    }
    const labelSummary = selected.map((m) => getMuscleShortLabel(m)).join(" + ");
    const breakdown =
      libraryMuscleRole === "primary"
        ? `<b class="is-primary">${primMatches} primary</b>`
        : `<b class="is-primary">${primMatches} primary</b> · <span>${secOnlyMatches} secondary</span>`;
    return `<span class="anatomy-readout-name">${escapeHtml(labelSummary)}</span><span class="anatomy-readout-counts">${breakdown}</span>`;
  }
  return `<span class="anatomy-readout-placeholder">Hover or tap any muscle group to inspect counts &amp; filter</span>`;
}

function updateAnatomyHoverReadout(hoveredMuscleId = null) {
  const el = $(".library-anatomy-panel .anatomy-hover-readout");
  if (!el) return;
  el.dataset.hovered = hoveredMuscleId || "";
  el.className = hoveredMuscleId
    ? "anatomy-hover-readout is-inspecting"
    : "anatomy-hover-readout";
  el.innerHTML = formatAnatomyReadoutMarkup(hoveredMuscleId);
}

function renderLibraryAnatomyPanelInner() {
  const sex = normalizeAnatomySex(state.profile?.anatomySex);
  const selected = getActiveLibraryMuscles();
  const counts = getLibraryMuscleCounts();
  return `<div class="library-anatomy-head">
      <div>
        <span class="micro">Target anatomy</span>
        <p class="help" style="margin:2px 0 0;">Click muscles on the ${sex} atlas to filter</p>
      </div>
      <div class="library-anatomy-actions">
        <div class="anatomy-sex-toggle" role="group" aria-label="Anatomy illustration model">
          <button type="button" class="tiny-btn ${sex === "male" ? "on" : ""}" data-set-anatomy-sex="male" aria-pressed="${sex === "male"}">Male</button>
          <button type="button" class="tiny-btn ${sex === "female" ? "on" : ""}" data-set-anatomy-sex="female" aria-pressed="${sex === "female"}">Female</button>
        </div>
      </div>
    </div>
    <div class="library-anatomy-controls">
      <div class="anatomy-role-toggle" role="group" aria-label="Muscle role filter">
        <button type="button" class="tiny-btn ${libraryMuscleRole === "all" ? "on" : ""}" data-set-muscle-role="all" aria-pressed="${libraryMuscleRole === "all"}">All roles</button>
        <button type="button" class="tiny-btn ${libraryMuscleRole === "primary" ? "on" : ""}" data-set-muscle-role="primary" aria-pressed="${libraryMuscleRole === "primary"}">Primary only</button>
      </div>
      ${selected.length ? `<button type="button" class="textlink" data-action="clear-library-muscles">All muscles</button>` : ""}
    </div>
    ${
      selected.length
        ? `<div class="library-selected-muscles">${selected
            .map((m) => {
              const c = counts[m] || { primary: 0, total: 0 };
              const countHint = libraryMuscleRole === "primary" ? `${c.primary}p` : `${c.primary}p/${c.total}`;
              return `<button type="button" class="muscle-chip primary is-matched" data-anatomy-muscle="${escapeHtml(m)}" title="Remove ${escapeHtml(formatMuscleLabel(m))} filter">${escapeHtml(getMuscleShortLabel(m))} <span class="chip-count">${countHint}</span> ×</button>`;
            })
            .join("")}</div>`
        : ""
    }
    <div class="anatomy-hover-readout" aria-live="polite" data-hovered="">${formatAnatomyReadoutMarkup(null, selected, counts)}</div>
    ${renderLibraryAnatomyPickerSVG({ sex, selectedMuscles: selected, muscleCounts: counts, roleFilter: libraryMuscleRole })}`;
}

function renderLibraryAnatomyPanel() {
  return `<div class="library-anatomy-panel">${renderLibraryAnatomyPanelInner()}</div>`;
}

function libraryCards() {
  const activeMuscles = getActiveLibraryMuscles();
  const baseItems = getLibraryBaseExercises();
  const matchInfo = new Map();

  shownExercises = baseItems
    .filter((e) => {
      if (activeMuscles.length === 0) return true;
      const meta = getExerciseMetadata(e.id);
      const prim = meta?.primaryMuscles || [];
      const sec = meta?.secondaryMuscles || [];
      const primHits = activeMuscles.filter((m) => prim.includes(m)).length;
      const secHits = activeMuscles.filter((m) => !prim.includes(m) && sec.includes(m)).length;
      if (libraryMuscleRole === "primary") {
        if (primHits === 0) return false;
      } else if (primHits + secHits === 0) {
        return false;
      }
      const specificity = prim.length > 0 ? primHits / prim.length : 0;
      matchInfo.set(e.id, { primHits, secHits, totalHits: primHits + secHits, specificity });
      return true;
    })
    .sort((a, b) => {
      if (activeMuscles.length > 0) {
        const am = matchInfo.get(a.id) || { primHits: 0, totalHits: 0, specificity: 0 };
        const bm = matchInfo.get(b.id) || { primHits: 0, totalHits: 0, specificity: 0 };
        if (bm.primHits !== am.primHits) return bm.primHits - am.primHits;
        if (bm.totalHits !== am.totalHits) return bm.totalHits - am.totalHits;
        if (bm.specificity !== am.specificity) return bm.specificity - am.specificity;
      }
      return a.name.localeCompare(b.name);
    });

  let primaryCount = 0;
  if (activeMuscles.length > 0) {
    for (const e of shownExercises) {
      if ((matchInfo.get(e.id)?.primHits || 0) > 0) primaryCount += 1;
    }
  }
  const count = $("#library-count");
  if (count) {
    const noun = shownExercises.length === 1 ? "exercise" : "exercises";
    if (activeMuscles.length > 0) {
      count.textContent =
        libraryMuscleRole === "primary"
          ? `${shownExercises.length} primary ${noun}`
          : `${shownExercises.length} ${noun} · ${primaryCount} primary`;
    } else {
      count.textContent = `${shownExercises.length} ${noun}`;
    }
  }
  return shownExercises.length
    ? shownExercises
        .map((e, i) => {
          const holdSummary = [e.holdName, e.gripType, e.edgeMm ? `${e.edgeMm} mm` : ""]
            .filter(Boolean)
            .join(" · ");
          const mi = activeMuscles.length > 0 ? matchInfo.get(e.id) : null;
          const roleBadge = mi
            ? mi.primHits > 0
              ? `<span class="muscle-match-badge is-primary">Primary target</span>`
              : `<span class="muscle-match-badge is-secondary">Secondary</span>`
            : "";
          return `<button type="button" class="exercise-card" data-demo="${i}" data-exercise-id="${escapeHtml(e.id)}"><div class="card-top"><span class="ex-icon tone${plans.findIndex((p) => p.id === e.plan) % 3}">${icon(e.plan, 18)}</span><span class="card-top-badges">${roleBadge}<span class="local-label">${e.block}</span></span></div><h3>${escapeHtml(e.name)}</h3><small>${escapeHtml(e.gear)}${holdSummary ? ` · ${escapeHtml(holdSummary)}` : ""}</small>${renderExerciseMetaChips(e, { highlightMuscles: activeMuscles })}<span class="textlink">${icon("play", 11)} View 3D movement</span></button>`;
        })
        .join("")
    : `<p class="empty">${
        activeMuscles.length > 0 && libraryMuscleRole === "primary"
          ? 'No exercises target this muscle as primary with the current filters. Try switching to "All roles" or clearing a filter.'
          : "No matching exercises. Try another search or filter."
      }</p>`;
}

function syncLibraryViewPanels() {
  const grid = $(".library-grid");
  if (grid) grid.innerHTML = libraryCards();
  const panel = $(".library-anatomy-panel");
  if (panel) panel.innerHTML = renderLibraryAnatomyPanelInner();
}

function renderLibraryView() {
  const session = getAdaptiveSession();
  updateHeaderTelemetry(session);
  const cards = libraryCards();
  const stimulusLabel = {
    max_strength: "Max Strength",
    power_rfd: "Power & RFD",
    hypertrophy: "Hypertrophy",
    strength_endurance: "Strength Endurance",
    plyometric_reactive: "Plyometric / Reactive",
    mobility_skill: "Mobility & Skill",
  };
  return (
    intro(
      "Movement index",
      "Exercise library",
      "Inspect every movement in interactive 3D with coaching cues, muscle maps, and Beastmaker hold guides.",
    ) +
    `<div class="toolbar">
      <label>${icon("search", 16)}<input type="search" id="search" placeholder="Search name, equipment, hold, or cue" aria-label="Search exercises by name, equipment, hold, or cue"></label>
      <select id="library-plan" aria-label="Filter by discipline">
        <option value="all">All disciplines</option>
        ${plans.map((p) => `<option value="${p.id}" ${libraryPlan === p.id ? "selected" : ""}>${titleFor[p.id]}</option>`).join("")}
      </select>
      <select id="library-block" aria-label="Filter by session block">
        <option value="all">All blocks</option>
        ${blockLabels.map((label) => `<option ${libraryBlock === label ? "selected" : ""}>${label}</option>`).join("")}
      </select>
      <select id="library-difficulty" aria-label="Filter by difficulty score">
        <option value="all">All difficulties</option>
        <option value="1-3" ${libraryDifficulty === "1-3" ? "selected" : ""}>Easy (1–3)</option>
        <option value="4-6" ${libraryDifficulty === "4-6" ? "selected" : ""}>Moderate (4–6)</option>
        <option value="7-8" ${libraryDifficulty === "7-8" ? "selected" : ""}>Hard (7–8)</option>
        <option value="9-10" ${libraryDifficulty === "9-10" ? "selected" : ""}>Elite (9–10)</option>
      </select>
      <select id="library-tier" aria-label="Filter by difficulty tier">
        <option value="all">All tiers</option>
        ${EXERCISE_TIERS.map((t) => `<option value="${t}" ${libraryTier === t ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
      </select>
      <select id="library-stimulus" aria-label="Filter by training stimulus">
        <option value="all">All stimuli</option>
        ${PRIMARY_STIMULI.map((st) => `<option value="${st}" ${libraryStimulus === st ? "selected" : ""}>${escapeHtml(stimulusLabel[st] || st)}</option>`).join("")}
      </select>
      <select id="library-muscle" class="sr-only" aria-label="Filter by muscle group">
        <option value="all">All muscles</option>
        ${CANONICAL_MUSCLE_IDS.map((m) => `<option value="${m}" ${libraryMuscle === m ? "selected" : ""}>${escapeHtml(formatMuscleLabel(m))}</option>`).join("")}
      </select>
      <span class="local-label" id="library-count" role="status">${shownExercises.length} ${shownExercises.length === 1 ? "exercise" : "exercises"}</span>
    </div>
    <div class="library-browser-layout">
      ${renderLibraryAnatomyPanel()}
      <div class="library-grid">${cards}</div>
    </div>` +
    renderFootline()
  );
}

// ============================================================================
// Secondary Dialog (#viewer): 3D Demo, Exercise Swap, & Athlete Profile Modal
// ============================================================================

function dialogHead(label, closeAction = "close-viewer") {
  return `<div class="dialog-head"><span class="micro">${label}</span><button type="button" class="square" data-action="${closeAction}" aria-label="Close">${icon("close", 16)}</button></div>`;
}

function boardGuide(e) {
  const model = resolveBoardModel(e?.gear);
  if (!model || !e?.gear?.startsWith("Beastmaker")) return "";
  const boardLabel = `Beastmaker ${model}`;
  const holdKey = e.boardHoldKey || e.id;
  const spec = getBoardHoldSpec(model, holdKey);
  const svg = boardGuideSVG(model, holdKey);
  const legend = `<div class="board-legend">
    <span><i class="dot-primary"></i>Working hold${spec.primary.length > 1 ? "s" : ""}</span>
    ${spec.assist.length ? `<span><i class="dot-assist"></i>Assist hand (offset)</span>` : ""}
  </div>`;
  return `<figure class="board-guide">
    <figcaption>
      <b>${escapeHtml(boardLabel)} · ${escapeHtml(e.holdName || spec.label)}</b>
      <span>Front view · ${escapeHtml(spec.label)}</span>
    </figcaption>
    <div class="board-guide-svg">${svg}</div>
    ${legend}
    <p>${escapeHtml(spec.instruction)} Match the layout to your board before loading it.</p>
    <small><a href="https://www.beastmaker.co.uk/products/beastmaker-${model}-beech" target="_blank" rel="noopener noreferrer">Compare the manufacturer’s board ↗</a></small>
  </figure>`;
}

function movementMarkup(e, preview = false) {
  return `<h1 id="dialog-title" tabindex="-1">${escapeHtml(e.name)}</h1>${fingerSpecsMarkup(e)}${boardGuide(e)}${
    e.gear?.startsWith("Beastmaker") ? '<p class="micro" style="margin-bottom:6px;">3D demo · board hold &amp; grip posture</p>' : ""
  }<div class="demo-stage">${demoSVG(e.id)}</div><div class="movement-meta"><span class="local-label">${escapeHtml(e.gear)}</span>${
    matchMedia("(prefers-reduced-motion: reduce)").matches
      ? ""
      : '<button type="button" class="textlink" data-action="motion">Pause animation</button>'
  }</div><p class="cue">${escapeHtml(e.cue)}</p><div class="dose">${
    preview && e.exampleEffort ? `<b>Example (${effortById(e.exampleEffort).name}):</b> ` : ""
  }${escapeHtml(e.dose)}${
    e.bothSides ? "<br><b>Left + right:</b> Complete the target on both sides before moving on." : ""
  }</div>`;
}

function showDemoModal(e) {
  if (!e) return;
  let item = e;
  if (e.gear?.startsWith("Beastmaker") && e.targetLoadKg == null) {
    const model = resolveBoardModel(e.gear) === "2000" ? "Beastmaker 2000" : "Beastmaker 1000";
    const meta = getFingerHoldMeta(
      e.id,
      model,
      state.profile.climbingGrade || "7a",
      state.profile.benchmarks.bodyweightKg || 70,
    );
    if (meta) item = { ...e, ...meta };
  }
  clearViewer3D();
  viewerDialog.innerHTML =
    dialogHead("Movement guide") +
    movementMarkup(item, Boolean(item.plan)) +
    `<div class="dialog-actions"><button type="button" class="neutral" data-action="close-viewer">Done</button></div>`;
  if (!viewerDialog.open) viewerDialog.showModal();
  const stage = viewerDialog.querySelector(".demo-stage");
  mount3DInto(stage, item.id, "viewer", { targetRpe: item.targetRpe });
  if (disposeViewer3D) viewerDialog.querySelector('[data-action="motion"]')?.remove();
  viewerDialog.querySelector("#dialog-title")?.focus({ preventScroll: true });
}

function showSwapModal(exercise, inPlayer = false) {
  if (!exercise) return;
  clearViewer3D();
  const activeGearSet = new Set(getEffectiveSessionGear());
  const isGearAllowed = (id) => {
    const meta = id ? getExerciseById(id) : null;
    return Boolean(meta && isExerciseCompatibleWithGear(meta, activeGearSet));
  };
  const {
    regressions: rawRegressions = [],
    progressions: rawProgressions = [],
    swaps: rawSwaps = [],
  } = exercise.alternatives || {};
  const regressions = rawRegressions.filter((it) => it?.id !== exercise.id && isGearAllowed(it?.id));
  const progressions = rawProgressions.filter((it) => it?.id !== exercise.id && isGearAllowed(it?.id));
  const swaps = rawSwaps.filter((it) => it?.id !== exercise.id && isGearAllowed(it?.id));
  const originalId = exercise.originalId || exercise.id;
  const origMeta = getExerciseById(originalId);
  const canRestoreOriginal = Boolean(
    exercise.swapped && origMeta && isExerciseCompatibleWithGear(origMeta, activeGearSet),
  );

  const listGroup = (title, items, badgeKind) =>
    items.length
      ? `<div style="margin-top:12px;"><span class="micro" style="color:var(--muted);">${title}</span><div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">${items
          .map(
            (it) =>
              `<button type="button" class="diff-row" data-apply-swap="${originalId}:${it.id}" data-in-player="${inPlayer ? "1" : "0"}" style="text-align:left;width:100%;">
                <div><b>${escapeHtml(it.name)}</b>${it.reason ? `<div class="help">${escapeHtml(it.reason)}</div>` : ""}</div>
                <span class="rationale-badge" data-kind="${badgeKind}">Select</span>
              </button>`,
          )
          .join("")}</div></div>`
      : "";

  const hasAnyOption = regressions.length || progressions.length || swaps.length || canRestoreOriginal;

  viewerDialog.innerHTML =
    dialogHead("Exercise swap & progression") +
    `<h1 id="dialog-title" tabindex="-1">${escapeHtml(exercise.name)}</h1>
    <p class="help">Choose an easier regression, harder progression, or joint-friendly alternative.</p>
    ${listGroup("Easier regressions", regressions, "caution")}
    ${listGroup("Harder progressions", progressions, "progress")}
    ${listGroup("Joint-friendly swaps", swaps, "swap")}
    ${
      canRestoreOriginal
        ? `<div style="margin-top:14px;"><button type="button" class="neutral" data-apply-swap="${originalId}:__reset__" data-in-player="${inPlayer ? "1" : "0"}">${icon("refresh", 13)} Restore original (${escapeHtml(origMeta.name)})</button></div>`
        : ""
    }
    ${!hasAnyOption ? `<p class="help" style="margin-top:12px;">No compatible swaps available for your current equipment.</p>` : ""}
    <div class="dialog-actions"><button type="button" class="ghost-btn" data-action="close-viewer">Cancel</button></div>`;

  if (!viewerDialog.open) viewerDialog.showModal();
  viewerDialog.querySelector("#dialog-title")?.focus({ preventScroll: true });
}

function showProfileModal() {
  clearViewer3D();
  viewerDialog.innerHTML =
    dialogHead("Athlete profile & calibration") +
    `<h1 id="dialog-title" tabindex="-1">Calibrate Fieldwork</h1>
    <p class="help" style="margin-bottom:14px;">Set your climbing grade, goal, weekly cadence, constraints, and key benchmarks.</p>
    <form id="modal-profile-form">
      ${profileFormFields(state.profile, "modal")}
      <div class="dialog-actions">
        <button type="button" class="ghost-btn" data-action="close-viewer">Cancel</button>
        <button type="submit" class="primary">${icon("check", 14)} Save & build wave</button>
      </div>
    </form>`;
  if (!viewerDialog.open) viewerDialog.showModal();
  viewerDialog.querySelector("#dialog-title")?.focus({ preventScroll: true });
}

viewerDialog.addEventListener("close", () => {
  if (!viewerDialog.open) clearViewer3D();
});

viewerDialog.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button");
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === "close-viewer") {
    viewerDialog.close();
  } else if (action === "motion") {
    const svg = viewerDialog.querySelector(".demo-stage svg");
    if (svg) {
      const paused = svg.animationsPaused();
      paused ? svg.unpauseAnimations() : svg.pauseAnimations();
      btn.textContent = paused ? "Pause animation" : "Play animation";
    }
  } else if (btn.dataset.applySwap) {
    const [origId, targetId] = btn.dataset.applySwap.split(":");
    const inPlayer = btn.dataset.inPlayer === "1";
    const activeGearSet = new Set(getEffectiveSessionGear());
    const curForGear = inPlayer && activePlayer ? activePlayer.exercises[activePlayer.i] : null;
    const resolvedTargetId =
      targetId === "__reset__"
        ? (curForGear?.originalId || curForGear?.id || origId)
        : targetId;
    const targetMeta = getExerciseById(resolvedTargetId);
    if (!targetMeta || !isExerciseCompatibleWithGear(targetMeta, activeGearSet)) {
      viewerDialog.close();
      notice("Requires disabled equipment.");
      return;
    }
    if (targetId === "__reset__") delete manualSwaps[origId];
    else manualSwaps[origId] = targetId;

    const clearReplaceFromOverride = (ovKey) => {
      const entry = coachStationOverrides[ovKey];
      if (!entry || typeof entry !== "object") return;
      if (!("replaceId" in entry) && !("reason" in entry)) return;
      const { replaceId: _replaceId, reason: _reason, ...rest } = entry;
      if (Object.keys(rest).length > 0) {
        coachStationOverrides = { ...coachStationOverrides, [ovKey]: rest };
      } else {
        const next = { ...coachStationOverrides };
        delete next[ovKey];
        coachStationOverrides = next;
      }
    };

    if (inPlayer && activePlayer) {
      const cur = activePlayer.exercises[activePlayer.i];
      if (cur) {
        const baseOrigId = cur.originalId || cur.id || origId;
        clearReplaceFromOverride(origId);
        clearReplaceFromOverride(baseOrigId);
        clearReplaceFromOverride(cur.id);
        const remainingRoundKeys = new Set();
        const remainingBlockLocalPos = new Set();
        let minLocalPos = Infinity;
        for (let idx = activePlayer.i; idx < activePlayer.exercises.length; idx++) {
          const st = activePlayer.exercises[idx];
          if (st.idx !== cur.idx) continue;
          if ((st.originalId || st.id) !== baseOrigId) continue;
          const hasLogged = (activePlayer.setsByIdx[idx] || []).some((s) => s?.logged);
          if (idx === activePlayer.i || !hasLogged) {
            const localPos = activePlayer.exercises.slice(0, idx).filter((x) => x.idx === cur.idx).length;
            minLocalPos = Math.min(minLocalPos, localPos);
            remainingBlockLocalPos.add(localPos);
            remainingRoundKeys.add(`${st.round ?? ""}|${st.superset ?? ""}`);
          }
        }
        for (const localPos of remainingBlockLocalPos) {
          clearReplaceFromOverride(`${cur.idx}:${localPos}`);
        }
        const blkList = activePlayer.session?.blocks?.[cur.idx]?.exercises || [];
        for (let bExIdx = 0; bExIdx < blkList.length; bExIdx++) {
          const blkItem = blkList[bExIdx];
          if (!blkItem) continue;
          const itemKey = `${blkItem.round ?? ""}|${blkItem.superset ?? ""}`;
          if (
            bExIdx >= minLocalPos &&
            (blkItem.originalId || blkItem.id) === baseOrigId &&
            remainingRoundKeys.has(itemKey)
          ) {
            clearReplaceFromOverride(`${cur.idx}:${bExIdx}`);
          }
        }
      }
      const { nextEx, blockedByGear } = applyLivePlayerSwap(origId, targetId);
      if (blockedByGear) {
        viewerDialog.close();
        return;
      }
      if (targetId !== "__reset__" && nextEx && nextEx.id !== targetId) {
        notice("Swap adjusted by tendon safety guardrail.");
        viewerDialog.close();
        return;
      }
    } else {
      clearReplaceFromOverride(origId);
      if (Array.isArray(currentAdaptive?.blocks)) {
        currentAdaptive.blocks.forEach((b, bIdx) => {
          (b?.exercises || []).forEach((ex, eIdx) => {
            if ((ex?.originalId || ex?.id) === origId || ex?.id === origId) {
              clearReplaceFromOverride(`${bIdx}:${eIdx}`);
            }
          });
        });
      }
      render();
    }
    viewerDialog.close();
    notice("Exercise updated.");
  }
});

viewerDialog.addEventListener("submit", (ev) => {
  if (ev.target.id === "modal-profile-form") {
    ev.preventDefault();
    saveProfileFromForm(ev.target);
    viewerDialog.close();
    render();
  }
});

// ============================================================================
// Command Palette (#cmdk — ⌘K / Ctrl+K)
// ============================================================================

let cmdkQuery = "";
let cmdkSelected = 0;

function getCommandEntries() {
  const list = [
    { group: "Navigate", label: "Today Cockpit", meta: "#today", run: () => { location.hash = "today"; } },
    { group: "Navigate", label: "Program & Mountain Wave", meta: "#program", run: () => { location.hash = "program"; } },
    { group: "Navigate", label: "Progress & Grip Radar", meta: "#progress", run: () => { location.hash = "progress"; } },
    { group: "Navigate", label: "Exercise Library", meta: "#library", run: () => { location.hash = "library"; } },
    { group: "Action", label: "Launch Action Mode Player", meta: "Start workout", run: () => startLiveSession() },
    { group: "Action", label: "Calibrate Athlete Profile", meta: "Benchmarks & grade", run: () => showProfileModal() },
    { group: "Action", label: `Switch to ${theme === "dark" ? "Light" : "Dark"} Theme`, meta: "Appearance", run: () => applyTheme(theme === "dark" ? "light" : "dark") },
    ...plans.map((p) => ({
      group: "Discipline",
      label: p.name,
      meta: titleFor[p.id],
      run: () => {
        sessionPlanId = p.id;
        activeStationIdx = -1;
        inspectedHoldKey = null;
        manualSwaps = {};
        coachStationOverrides = {};
        coachAddedExercises = [];
        persistState();
        location.hash = "today";
        render();
      },
    })),
    ...fingerWorkouts.map((fw) => ({
      group: "Finger Protocol",
      label: fw.name,
      meta: "Beastmaker",
      run: () => {
        sessionPlanId = "climb";
        sessionClimbFocus = "fingers";
        sessionFingerWorkout = fw.id;
        state.profile.climbFocus = "fingers";
        state.profile.fingerWorkout = fw.id;
        activeStationIdx = -1;
        inspectedHoldKey = null;
        manualSwaps = {};
        coachStationOverrides = {};
        coachAddedExercises = [];
        persistState();
        location.hash = "today";
        render();
      },
    })),
    ...climbingGrades.map((g) => ({
      group: "Grade",
      label: `Set Climbing Grade ${g.label}`,
      meta: `${g.tier} · ${g.defaultEdgeMm}mm`,
      run: () => {
        state = { ...state, profile: { ...state.profile, climbingGrade: g.id, updatedAt: Date.now() } };
        persistState();
        render();
        notice(`Climbing grade set to ${g.label}.`);
      },
    })),
    ...libraryItems().map((ex) => ({
      group: "3D Exercise",
      label: ex.name,
      meta: [ex.gear, ex.holdName, ex.gripType].filter(Boolean).join(" · "),
      run: () => showDemoModal(ex),
    })),
  ];

  const q = cmdkQuery.trim().toLowerCase();
  if (!q) return list.slice(0, 14);
  return list
    .filter((it) => `${it.group} ${it.label} ${it.meta}`.toLowerCase().includes(q))
    .slice(0, 18);
}

function renderCmdkList() {
  const entries = getCommandEntries();
  if (cmdkSelected >= entries.length) cmdkSelected = 0;
  const listEl = $("#cmdk-list", cmdkDialog);
  const inputEl = $("#cmdk-input", cmdkDialog);
  if (!listEl) return;
  listEl.innerHTML = entries.length
    ? entries
        .map(
          (it, idx) =>
            `<button type="button" id="cmdk-opt-${idx}" role="option" aria-selected="${idx === cmdkSelected}" class="cmdk-item ${idx === cmdkSelected ? "active" : ""}" data-cmdk-idx="${idx}">
              <span><b>${escapeHtml(it.label)}</b></span>
              <span class="cmdk-item-meta">${escapeHtml(it.group)} · ${escapeHtml(it.meta)}</span>
            </button>`,
        )
        .join("")
    : `<p class="empty" style="padding:14px;">No matching commands or exercises.</p>`;
  if (inputEl) {
    if (entries.length) inputEl.setAttribute("aria-activedescendant", `cmdk-opt-${cmdkSelected}`);
    else inputEl.removeAttribute("aria-activedescendant");
  }
  listEl.querySelector(".cmdk-item.active")?.scrollIntoView?.({ block: "nearest" });
}

function openCmdk() {
  cmdkQuery = "";
  cmdkSelected = 0;
  cmdkDialog.innerHTML = `
    <div class="cmdk-input-bar">
      ${icon("search", 16)}
      <input type="search" id="cmdk-input" role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-autocomplete="list" placeholder="Jump to discipline, protocol, grade (e.g. 8b), or any 3D exercise…" aria-label="Command palette search" />
      <kbd>ESC</kbd>
    </div>
    <h1 id="cmdk-title" class="sr">Command Palette</h1>
    <div class="cmdk-list" id="cmdk-list" role="listbox"></div>`;
  if (!cmdkDialog.open) cmdkDialog.showModal();
  renderCmdkList();
  $("#cmdk-input", cmdkDialog)?.focus();
}

cmdkDialog?.addEventListener("input", (ev) => {
  if (ev.target.id === "cmdk-input") {
    cmdkQuery = ev.target.value;
    cmdkSelected = 0;
    renderCmdkList();
  }
});

cmdkDialog?.addEventListener("keydown", (ev) => {
  const entries = getCommandEntries();
  if (ev.key === "ArrowDown") {
    ev.preventDefault();
    cmdkSelected = (cmdkSelected + 1) % Math.max(1, entries.length);
    renderCmdkList();
  } else if (ev.key === "ArrowUp") {
    ev.preventDefault();
    cmdkSelected = (cmdkSelected - 1 + Math.max(1, entries.length)) % Math.max(1, entries.length);
    renderCmdkList();
  } else if (ev.key === "Enter" && entries[cmdkSelected]) {
    ev.preventDefault();
    if (ev.isComposing || ev.keyCode === 229) return;
    const fn = entries[cmdkSelected].run;
    cmdkDialog.close();
    fn();
  }
});

cmdkDialog?.addEventListener("click", (ev) => {
  const item = ev.target.closest("[data-cmdk-idx]");
  if (!item) return;
  const entries = getCommandEntries();
  const chosen = entries[Number(item.dataset.cmdkIdx)];
  if (chosen) {
    cmdkDialog.close();
    chosen.run();
  }
});

if (typeof HTMLDialogElement !== "undefined" && !("closedBy" in HTMLDialogElement.prototype)) {
  const outsideDialog = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dlg of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dlg.addEventListener("pointerdown", (e) => {
      pressedOutside = outsideDialog(e, dlg);
    });
    dlg.addEventListener("pointerup", (e) => {
      if (pressedOutside && outsideDialog(e, dlg)) dlg.close();
    });
  }
}

// ============================================================================
// Full-Screen "Action Mode" Live Player (#player) + Post-Session Debrief
// ============================================================================

const PREP_SECONDS = 10;
const SWAP_NOTICE_MS = 3000;
let activePlayer = null;
let playerTimerId = null;
let swapNoticeTimerId = null;

function clearSwapSidesNotice() {
  if (swapNoticeTimerId) {
    clearTimeout(swapNoticeTimerId);
    swapNoticeTimerId = null;
  }
  const el = $("#player-swap-notice", playerDialog);
  if (el) {
    el.className = "swap-sides-notice";
    el.hidden = true;
  }
}

function showSwapSidesNotice(detail = "Switch to the other side") {
  const el = $("#player-swap-notice", playerDialog);
  if (!el) return;
  if (swapNoticeTimerId) {
    clearTimeout(swapNoticeTimerId);
    swapNoticeTimerId = null;
  }
  el.className = "swap-sides-notice";
  el.innerHTML = `<strong>Swap sides</strong><span>${escapeHtml(detail)}</span>`;
  el.hidden = false;
  // Force reflow so re-triggering restarts the 3s blur-out animation cleanly
  void el.offsetWidth;
  el.className = "swap-sides-notice is-visible";
  swapNoticeTimerId = setTimeout(() => {
    swapNoticeTimerId = null;
    const live = $("#player-swap-notice", playerDialog);
    if (live) {
      live.className = "swap-sides-notice";
      live.hidden = true;
    }
  }, SWAP_NOTICE_MS);
}

function triggerSwapSidesCue(detail = "Switch to the other side") {
  playVoiceCue("swap-sides", "switch");
  showSwapSidesNotice(detail);
}

function getSessionElapsedSeconds(a = activePlayer) {
  if (!a) return 0;
  let sec = Number(a.sessionElapsedSec) || 0;
  if (
    a.sessionActiveSince != null &&
    !a.confirmExit &&
    a.mode !== "done" &&
    a.mode !== "debrief" &&
    a.mode !== "summary"
  ) {
    const delta = Math.max(0, (Date.now() - a.sessionActiveSince) / 1000);
    sec += Math.min(delta, 3 * 3600);
  }
  return Math.max(sec, Number(a.accumulated) || 0);
}

function freezeSessionClock(a = activePlayer) {
  if (!a || a.sessionActiveSince == null) return;
  const delta = Math.max(0, (Date.now() - a.sessionActiveSince) / 1000);
  a.sessionElapsedSec = (Number(a.sessionElapsedSec) || 0) + Math.min(delta, 3 * 3600);
  a.sessionActiveSince = null;
}

function resumeSessionClock(a = activePlayer) {
  if (!a || a.confirmExit || a.mode === "done" || a.mode === "debrief" || a.mode === "summary") return;
  if (a.sessionActiveSince == null) a.sessionActiveSince = Date.now();
}

function savePlayerDraft() {
  if (!activePlayer || activePlayer.mode === "summary") return;
  try {
    const draft = {
      savedAt: Date.now(),
      session: activePlayer.session,
      exercises: activePlayer.exercises,
      i: activePlayer.i,
      accumulated: activePlayer.accumulated,
      sessionElapsedSec: Math.round(getSessionElapsedSeconds(activePlayer)),
      mode: activePlayer.mode === "debrief" ? "debrief" : "ready",
      setsByIdx: activePlayer.setsByIdx,
      autoreg: activePlayer.autoreg,
      debrief: activePlayer.debrief,
    };
    localStorage.setItem("fieldwork.activeDraft", JSON.stringify(draft));
  } catch {
    // Ignore storage quota errors during draft auto-save
  }
}

function loadPlayerDraft() {
  try {
    const raw = localStorage.getItem("fieldwork.activeDraft");
    if (!raw) return null;
    const draft = JSON.parse(raw);
    if (!draft || !Array.isArray(draft.exercises) || !draft.exercises.length || !Array.isArray(draft.setsByIdx)) {
      return null;
    }
    const loggedCount = draft.setsByIdx.reduce(
      (sum, arr) => sum + (Array.isArray(arr) ? arr.filter((s) => s?.logged).length : 0),
      0,
    );
    if (loggedCount === 0 && draft.mode !== "debrief") return null;
    return { ...draft, loggedCount };
  } catch {
    return null;
  }
}

function clearPlayerDraft() {
  try {
    localStorage.removeItem("fieldwork.activeDraft");
  } catch {
    // Ignore
  }
}

function resumeSessionFromDraft(draft) {
  if (!draft || !Array.isArray(draft.exercises) || !draft.exercises.length) return;
  if (playerTimerId) {
    clearInterval(playerTimerId);
    playerTimerId = null;
  }
  clearPlayer3D();
  clearStage3D();
  if (viewerDialog?.open) viewerDialog.close();
  if (cmdkDialog?.open) cmdkDialog.close();
  const idx = Math.max(0, Math.min(draft.exercises.length - 1, Number(draft.i) || 0));
  const curEx = draft.exercises[idx];
  activePlayer = {
    session: draft.session,
    exercises: draft.exercises,
    i: idx,
    accumulated: Number(draft.accumulated) || 0,
    sessionElapsedSec: Number(draft.sessionElapsedSec) || Number(draft.accumulated) || 0,
    sessionActiveSince: draft.mode === "debrief" ? null : Date.now(),
    mode: draft.mode === "debrief" ? "debrief" : "ready",
    intervalQueue: buildIntervalQueue(curEx),
    intervalIdx: 0,
    sideCueFired: false,
    timerTotal: getPlannedWorkSeconds(curEx),
    timerElapsed: 0,
    timerSince: performance.now(),
    lastBeepSec: Math.min(6, Math.ceil(getPlannedWorkSeconds(curEx))),
    paused: true,
    skippedBoard: false,
    setsByIdx: draft.setsByIdx,
    autoreg: Array.isArray(draft.autoreg) ? draft.autoreg : draft.exercises.map(() => null),
    debrief: draft.debrief || {
      sessionRpe: 7,
      fatigue: 3,
      pump: 3,
      sorenessTags: [],
      notes: "",
      format: "standard",
      benchmarkName: null,
      targetRounds: null,
      roundsCompleted: null,
      extraReps: 0,
      finishSeconds: null,
    },
    savedResult: null,
  };
  if (activePlayer.mode !== "debrief") {
    initReadyPhase();
  }
  warmAudioEngine();
  if (!playerDialog.open) playerDialog.showModal();
  requestScreenWakeLock();
  if (activePlayer.mode === "debrief") renderDebriefScreen();
  else renderPlayerScreen();
  playerTimerId = setInterval(tickPlayer, 200);
}

function rpeZone(val) {
  const n = Number(val) || 0;
  if (n <= 3) return "easy";
  if (n <= 6) return "mod";
  if (n <= 8) return "hard";
  return "max";
}

const PINCH_EXERCISE_IDS = new Set(["pinch-lift", "pinch-hold", "plate-pinch"]);

function isPinchExercise(ex) {
  return Boolean(
    ex && (PINCH_EXERCISE_IDS.has(ex.id) || ex.gear === "Pinch block" || ex.gripAxis === "pinch"),
  );
}

function createInitialSetsForExercise(ex) {
  const count = Math.max(1, ex.targetSets || 1);
  const isHold = ex.targetHoldSec != null && ex.targetReps == null;
  const usesLoad =
    ex.targetLoadKg != null ||
    ex.recommendedLoadKg != null ||
    Boolean(ex.loadEquipment) ||
    ex.gear?.startsWith("Beastmaker") ||
    isPinchExercise(ex);
  const defaultRpe = ex.idx === 0 ? 3 : ex.idx === 2 ? 2 : (ex.targetRpe ? Math.round(ex.targetRpe * 2) / 2 : 7);
  return Array.from({ length: count }, () => ({
    reps: isHold ? null : (ex.targetReps ?? 8),
    holdSec: isHold ? (ex.targetHoldSec ?? 20) : null,
    loadKg: usesLoad ? (ex.targetLoadKg ?? ex.recommendedLoadKg ?? 0) : null,
    rpe: defaultRpe,
    quality: "clean",
    logged: false,
  }));
}

function getPlannedWorkSeconds(ex) {
  if (!ex) return 60;
  const hold = Number(ex.targetHoldSec);
  if (Number.isFinite(hold) && hold > 0 && ex.targetReps == null) return Math.round(hold);
  const ivWork = Number(ex.intervals?.workSec);
  if (Number.isFinite(ivWork) && ivWork > 0 && ex.intervals?.mode !== "standard") return Math.round(ivWork);
  return Math.max(1, Math.round(Number(ex.seconds) || 60));
}

function buildIntervalQueue(ex) {
  const iv = ex?.intervals;
  if (!iv || iv.mode === "standard") {
    if (!ex || isRepBasedExercise(ex)) return null;
    const holdSec = Number(ex.targetHoldSec);
    if (!Number.isFinite(holdSec) || holdSec <= 0) return null;
    const workSec = Math.max(1, Math.round(holdSec));
    const sets = Math.max(1, Number(ex.targetSets ?? iv?.sets) || 1);
    const restSec = Math.max(0, Number(ex.restSec ?? iv?.setRestSec ?? iv?.restSec) || 0);
    const perSide = Boolean(ex.bothSides ?? iv?.perSide);
    if (sets <= 1 && !perSide) return null;
    const queue = [];
    for (let s = 1; s <= sets; s++) {
      if (perSide) {
        queue.push({
          kind: "work",
          mode: "hold",
          phaseLabel: "HOLD",
          ringMode: "work",
          duration: workSec,
          setNum: s,
          totalSets: sets,
          repNum: 1,
          totalReps: 2,
          sideLabel: "LEFT",
        });
        queue.push({
          kind: "switch",
          mode: "hold",
          phaseLabel: "SWITCH",
          ringMode: "rest",
          duration: 5,
          setNum: s,
          totalSets: sets,
          repNum: 1,
          totalReps: 2,
        });
        queue.push({
          kind: "work",
          mode: "hold",
          phaseLabel: "HOLD",
          ringMode: "work",
          duration: workSec,
          setNum: s,
          totalSets: sets,
          repNum: 2,
          totalReps: 2,
          sideLabel: "RIGHT",
        });
      } else {
        queue.push({
          kind: "work",
          mode: "hold",
          phaseLabel: "HOLD",
          ringMode: "work",
          duration: workSec,
          setNum: s,
          totalSets: sets,
          repNum: 1,
          totalReps: 1,
        });
      }
      if (s < sets && restSec > 0) {
        queue.push({
          kind: "rest",
          mode: "hold",
          phaseLabel: "REST",
          ringMode: "rest",
          duration: restSec,
          setNum: s,
          totalSets: sets,
          repNum: 1,
          totalReps: 1,
        });
      }
    }
    return queue.length ? queue : null;
  }
  const mode = iv.mode;
  const workSec = Math.max(1, Number(iv.workSec) || 10);
  const restSec = Math.max(0, Number(iv.restSec) || 0);
  const reps = Math.max(1, Number(iv.reps) || 1);
  const sets = Math.max(1, Number(iv.sets) || 1);
  const setRestSec = Math.max(0, Number(iv.setRestSec ?? restSec) || 0);
  const perSide = Boolean(iv.perSide ?? ex?.bothSides);
  const queue = [];

  const queueDuration = () => queue.reduce((sum, item) => sum + item.duration, 0);
  const slotBudget = Number(ex?.seconds) || 0;

  if (mode === "repeater") {
    for (let s = 1; s <= sets; s++) {
      for (let r = 1; r <= reps; r++) {
        queue.push({
          kind: "work",
          mode,
          phaseLabel: "HANG",
          ringMode: "work",
          duration: workSec,
          setNum: s,
          totalSets: sets,
          repNum: r,
          totalReps: reps,
        });
        if (r < reps && restSec > 0) {
          queue.push({
            kind: "rest",
            mode,
            phaseLabel: "OFF",
            ringMode: "rest",
            duration: restSec,
            setNum: s,
            totalSets: sets,
            repNum: r,
            totalReps: reps,
          });
        }
      }
      const finalRest = s < sets ? setRestSec : Math.min(setRestSec, Math.max(0, slotBudget - queueDuration()));
      if (finalRest > 0) {
        queue.push({
          kind: "rest",
          mode,
          phaseLabel: "REST",
          ringMode: "rest",
          duration: finalRest,
          setNum: s,
          totalSets: sets,
          repNum: reps,
          totalReps: reps,
        });
      }
    }
  } else if (mode === "hang") {
    const workPhaseLabel = isPinchExercise(ex) ? "HOLD" : "HANG";
    for (let s = 1; s <= sets; s++) {
      if (perSide) {
        queue.push({
          kind: "work",
          mode,
          phaseLabel: workPhaseLabel,
          ringMode: "work",
          duration: workSec,
          setNum: s,
          totalSets: sets,
          repNum: 1,
          totalReps: 2,
          sideLabel: "LEFT",
        });
        queue.push({
          kind: "switch",
          mode,
          phaseLabel: "SWITCH",
          ringMode: "rest",
          duration: 5,
          setNum: s,
          totalSets: sets,
          repNum: 1,
          totalReps: 2,
        });
        queue.push({
          kind: "work",
          mode,
          phaseLabel: workPhaseLabel,
          ringMode: "work",
          duration: workSec,
          setNum: s,
          totalSets: sets,
          repNum: 2,
          totalReps: 2,
          sideLabel: "RIGHT",
        });
      } else {
        queue.push({
          kind: "work",
          mode,
          phaseLabel: workPhaseLabel,
          ringMode: "work",
          duration: workSec,
          setNum: s,
          totalSets: sets,
          repNum: 1,
          totalReps: 1,
        });
      }
      const finalRest = s < sets ? setRestSec : Math.min(setRestSec, Math.max(0, slotBudget - queueDuration()));
      if (finalRest > 0) {
        queue.push({
          kind: "rest",
          mode,
          phaseLabel: "REST",
          ringMode: "rest",
          duration: finalRest,
          setNum: s,
          totalSets: sets,
          repNum: 1,
          totalReps: 1,
        });
      }
    }
  } else if (mode === "tabata") {
    for (let s = 1; s <= sets; s++) {
      for (let r = 1; r <= reps; r++) {
        queue.push({
          kind: "work",
          mode,
          phaseLabel: "WORK",
          ringMode: "work",
          duration: workSec,
          setNum: s,
          totalSets: sets,
          repNum: r,
          totalReps: reps,
          perSideMidpoint: perSide && workSec >= 10,
        });
        const restDur = r < reps ? restSec : s < sets ? setRestSec : restSec;
        if (restDur > 0) {
          queue.push({
            kind: "rest",
            mode,
            phaseLabel: "REST",
            ringMode: "rest",
            duration: restDur,
            setNum: s,
            totalSets: sets,
            repNum: r,
            totalReps: reps,
          });
        }
      }
    }
  } else {
    for (let s = 1; s <= sets; s++) {
      queue.push({
        kind: "work",
        mode,
        phaseLabel: "WORK",
        ringMode: "work",
        duration: workSec,
        setNum: s,
        totalSets: sets,
        repNum: 1,
        totalReps: 1,
        perSideMidpoint: perSide && workSec >= 6,
      });
      const restDur = s < sets ? setRestSec || restSec : restSec || setRestSec;
      if (restDur > 0) {
        queue.push({
          kind: "rest",
          mode,
          phaseLabel: "REST",
          ringMode: "rest",
          duration: restDur,
          setNum: s,
          totalSets: sets,
          repNum: 1,
          totalReps: 1,
        });
      }
    }
  }
  return queue.length ? queue : null;
}

function currentIntervalStep(a = activePlayer) {
  if (!a?.intervalQueue?.length) return null;
  return a.intervalQueue[Math.max(0, Math.min(a.intervalQueue.length - 1, a.intervalIdx || 0))] || null;
}

function getIntervalHudState(a = activePlayer) {
  if (!a) return { subphase: "work", hudText: "", statusText: "" };
  if (a.mode === "ready") {
    const curName = a.exercises?.[a.i]?.name || "Next station";
    const text = `Ready · Press Start for ${curName}`;
    return { subphase: "ready", hudText: text, statusText: text };
  }
  if (a.mode === "prep") {
    return {
      subphase: "prep",
      hudText: a.intervalQueue
        ? "GET READY · Assume position · Interval queued"
        : "GET READY · Assume position",
      statusText: "Get ready — assume position.",
    };
  }
  if (a.mode === "rest" && a.restAdvanceAfter && a.restNextName) {
    const text = `Rest · Next up: ${a.restNextName}`;
    return { subphase: "rest", hudText: text, statusText: text };
  }
  if (a.mode === "rest") {
    return {
      subphase: "rest",
      hudText: "REST · Recover before next set",
      statusText: "Rest interval active.",
    };
  }
  if (a.mode === "done") {
    return {
      subphase: "done",
      hudText: "Interval block complete",
      statusText: "Exercise timer complete.",
    };
  }
  if (a.mode === "reps") {
    return {
      subphase: "reps",
      hudText: "",
      statusText: "Rep-based set active.",
    };
  }
  const step = currentIntervalStep(a);
  if (!step) {
    return {
      subphase: "work",
      hudText: "",
      statusText: "Work timer active.",
    };
  }
  if (step.kind === "work") {
    let text;
    const sideTag = step.perSideMidpoint
      ? a.sideCueFired
        ? " · RIGHT SIDE"
        : " · LEFT SIDE"
      : "";
    if (step.mode === "repeater") {
      text = `Set ${step.setNum}/${step.totalSets} · Rep ${step.repNum}/${step.totalReps} · HANG`;
    } else if (step.mode === "hang") {
      text = `Set ${step.setNum}/${step.totalSets} · ${step.phaseLabel || "HANG"}${step.sideLabel ? ` · ${step.sideLabel}` : ""}`;
    } else if (step.mode === "hold") {
      text = `Set ${step.setNum}/${step.totalSets} · HOLD${step.sideLabel ? ` · ${step.sideLabel}` : ""}`;
    } else if (step.mode === "tabata") {
      text = `Set ${step.setNum}/${step.totalSets} · Round ${step.repNum}/${step.totalReps} · WORK${sideTag}`;
    } else {
      text = `${step.mode.toUpperCase()} · WORK${sideTag}`;
    }
    return { subphase: "work", hudText: text, statusText: text };
  }
  if (step.kind === "switch") {
    const text = `Set ${step.setNum}/${step.totalSets} · SWITCH HANDS`;
    return { subphase: "switch", hudText: text, statusText: text };
  }
  const restText =
    step.phaseLabel === "OFF"
      ? `Set ${step.setNum}/${step.totalSets} · Rep ${step.repNum}/${step.totalReps} · OFF`
      : step.mode === "repeater" || step.mode === "hang" || step.mode === "hold"
        ? `Set ${step.setNum}/${step.totalSets} · REST · Recover`
        : `${step.mode.toUpperCase()} · REST · Recover`;
  return { subphase: "rest", hudText: restText, statusText: restText };
}

function shouldKeepScreenAwake() {
  return Boolean(keepAwakeEnabled && activePlayer && activePlayer.mode !== "summary");
}

function wakeLockButtonInfo() {
  if (!keepAwakeEnabled) {
    return {
      state: "off",
      label: "Sleep OK",
      title: "Screen sleep allowed — tap to keep screen awake during training",
    };
  }
  if (wakeLockState === "active") {
    return {
      state: "active",
      label: "Awake",
      title: "Screen will stay awake during training — tap to allow sleep",
    };
  }
  if (wakeLockState === "unsupported") {
    return {
      state: "unsupported",
      label: "Awake N/A",
      title: "Screen Wake Lock requires HTTPS or localhost in this browser",
    };
  }
  if (wakeLockState === "denied") {
    return {
      state: "denied",
      label: "Awake off",
      title: "Screen Wake Lock was blocked (e.g. battery saver) — tap to retry",
    };
  }
  return {
    state: "idle",
    label: "Awake",
    title: "Keeping screen awake during training",
  };
}

function updateWakeLockUI() {
  const btn = $('button[data-action="toggle-wakelock"]', playerDialog);
  if (!btn) return;
  const info = wakeLockButtonInfo();
  btn.dataset.state = info.state;
  btn.setAttribute("aria-pressed", String(info.state === "active"));
  btn.setAttribute("title", info.title);
  if (info.state === "active") btn.classList?.add?.("on");
  else if (typeof btn.classList?.remove === "function") btn.classList.remove("on");
  else btn.setAttribute("class", (btn.getAttribute("class") || "").replace(/\bon\b/g, "").trim());
  const labelEl = $(".wakelock-label", btn);
  if (labelEl) labelEl.textContent = info.label;
}

async function requestScreenWakeLock() {
  if (!shouldKeepScreenAwake()) return false;
  if (wakeLockSentinel && !wakeLockSentinel.released) {
    wakeLockState = "active";
    updateWakeLockUI();
    return true;
  }
  if (wakeLockPending) return wakeLockPending;

  const wl = typeof navigator !== "undefined" ? navigator.wakeLock : null;
  if (!wl || typeof wl.request !== "function") {
    wakeLockState = "unsupported";
    updateWakeLockUI();
    return false;
  }
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    return false;
  }

  const pending = (async () => {
    try {
      const sentinel = await wl.request("screen");
      if (!sentinel || !shouldKeepScreenAwake()) {
        if (sentinel && !sentinel.released && typeof sentinel.release === "function") {
          sentinel.release().catch(() => {});
        }
        return false;
      }
      wakeLockSentinel = sentinel;
      wakeLockState = "active";
      sentinel.addEventListener?.("release", () => {
        if (wakeLockSentinel === sentinel) {
          wakeLockSentinel = null;
          wakeLockState = "idle";
          updateWakeLockUI();
        }
      });
      updateWakeLockUI();
      return true;
    } catch {
      wakeLockState = "denied";
      updateWakeLockUI();
      return false;
    } finally {
      if (wakeLockPending === pending) wakeLockPending = null;
    }
  })();

  wakeLockPending = pending;
  return pending;
}

async function releaseScreenWakeLock() {
  const sentinel = wakeLockSentinel;
  wakeLockSentinel = null;
  wakeLockState = "idle";
  updateWakeLockUI();
  if (sentinel && !sentinel.released && typeof sentinel.release === "function") {
    try {
      await sentinel.release();
    } catch {
      // Ignore release errors when document is already hidden/unloading
    }
  }
}

document.addEventListener?.("visibilitychange", () => {
  if (document.visibilityState === "visible" && shouldKeepScreenAwake()) {
    requestScreenWakeLock();
  }
});

window.addEventListener?.("pagehide", () => {
  releaseScreenWakeLock();
});

function startLiveSession() {
  if (playerTimerId) {
    clearInterval(playerTimerId);
    playerTimerId = null;
  }
  clearPlayer3D();
  clearStage3D();
  if (viewerDialog?.open) viewerDialog.close();
  if (cmdkDialog?.open) cmdkDialog.close();
  const session = getAdaptiveSession();
  const exercises = session.blocks.flatMap((b, i) => {
    if (includedBlocks[i] === false) return [];
    if (b?.isCoachBlock) {
      const roundsCount = Math.max(1, Number(b.rounds) || 1);
      const out = [];
      for (let r = 1; r <= roundsCount; r++) {
        for (const e of b.exercises || []) {
          out.push({
            ...e,
            block: b.name || blockLabels[i] || "Block",
            blockId: b.id,
            idx: i,
            round: r,
            rounds: roundsCount,
            restSecBetweenRounds: b.restSecBetweenRounds ?? null,
            isCoachBlock: true,
            targetSets: 1,
          });
        }
      }
      return out;
    }
    return b.exercises.map((e) => ({ ...e, block: blockLabels[i], idx: i }));
  });
  if (!exercises.length) {
    notice("Select at least one block to start training.");
    return;
  }
  const mainBlock = session.blocks?.[1];
  const mainFormat = mainBlock?.format || "standard";
  const benchmarkName = mainBlock?.benchmarkName || null;
  const targetRounds = mainBlock?.targetRounds ?? null;
  const isCondFmt =
    ["circuit", "emom", "amrap", "tabata"].includes(mainFormat) || Boolean(benchmarkName);
  const firstIsReps = isRepBasedExercise(exercises[0]);
  activePlayer = {
    session,
    exercises,
    i: 0,
    accumulated: 0,
    sessionElapsedSec: 0,
    sessionActiveSince: Date.now(),
    mode: firstIsReps ? "reps" : "prep", // 'prep' | 'work' | 'reps' | 'rest' | 'done' | 'debrief' | 'summary'
    intervalQueue: buildIntervalQueue(exercises[0]),
    intervalIdx: 0,
    sideCueFired: false,
    timerTotal: firstIsReps ? getPlannedWorkSeconds(exercises[0]) : PREP_SECONDS,
    timerElapsed: 0,
    timerSince: performance.now(),
    repPhaseStartedAt: firstIsReps ? performance.now() : null,
    lastBeepSec: Math.min(6, PREP_SECONDS),
    paused: firstIsReps,
    skippedBoard: false,
    warmupSkipped: !includedBlocks[0],
    warmupWarnDismissed: false,
    setsByIdx: exercises.map(createInitialSetsForExercise),
    autoreg: exercises.map(() => null),
    debrief: {
      sessionRpe: 7,
      fatigue: 3,
      pump: 3,
      sorenessTags: Object.entries(checkIn.soreness)
        .filter(([, v]) => v >= 2)
        .map(([k]) => k),
      notes: "",
      format: mainFormat,
      benchmarkName,
      targetRounds,
      roundsCompleted: isCondFmt ? targetRounds ?? 1 : null,
      extraReps: 0,
      finishSeconds: null,
    },
    savedResult: null,
  };
  playerDialog.dataset.phase = firstIsReps ? "reps" : "prep";
  warmAudioEngine();
  if (!playerDialog.open) playerDialog.showModal();
  requestScreenWakeLock();
  renderPlayerScreen();
  playerTimerId = setInterval(tickPlayer, 200);
}

function currentTimerElapsed() {
  if (!activePlayer) return 0;
  return (
    activePlayer.timerElapsed +
    (activePlayer.paused
      ? 0
      : Math.max(0, performance.now() - activePlayer.timerSince) / 1000)
  );
}

function pausePlayer() {
  if (!activePlayer || activePlayer.paused) return;
  activePlayer.timerElapsed = currentTimerElapsed();
  activePlayer.paused = true;
}

function resumePlayer() {
  if (!activePlayer || activePlayer.mode === "reps" || activePlayer.mode === "done" || activePlayer.mode === "debrief" || activePlayer.mode === "summary") return;
  activePlayer.timerSince = performance.now();
  activePlayer.paused = false;
  if (shouldKeepScreenAwake() && !wakeLockSentinel) {
    requestScreenWakeLock();
  }
}

function initWorkPhase() {
  if (!activePlayer) return;
  const ex = activePlayer.exercises[activePlayer.i];
  const queue = buildIntervalQueue(ex);
  delete activePlayer.restReturnMode;
  delete activePlayer.restAdvanceAfter;
  delete activePlayer.restNextName;
  if (isRepBasedExercise(ex)) {
    activePlayer.mode = "reps";
    activePlayer.intervalQueue = queue;
    activePlayer.intervalIdx = 0;
    activePlayer.sideCueFired = false;
    activePlayer.timerTotal = getPlannedWorkSeconds(ex);
    activePlayer.timerElapsed = 0;
    activePlayer.timerSince = performance.now();
    activePlayer.repPhaseStartedAt = performance.now();
    activePlayer.paused = true;
    playerDialog.dataset.phase = "reps";
    return;
  }
  activePlayer.mode = "work";
  activePlayer.intervalQueue = queue;
  activePlayer.intervalIdx = 0;
  activePlayer.sideCueFired = false;
  activePlayer.timerTotal = queue ? queue[0].duration : getPlannedWorkSeconds(ex);
  activePlayer.timerElapsed = 0;
  activePlayer.timerSince = performance.now();
  activePlayer.repPhaseStartedAt = null;
  activePlayer.lastBeepSec = Math.min(6, Math.ceil(activePlayer.timerTotal));
  activePlayer.paused = false;
  warmAudioEngine();
  playerDialog.dataset.phase = "work";
}

function initPrepPhase() {
  const a = activePlayer;
  if (!a) return;
  const ex = a.exercises[a.i];
  delete a.restReturnMode;
  delete a.restAdvanceAfter;
  delete a.restNextName;
  if (isRepBasedExercise(ex)) {
    initWorkPhase();
    return;
  }
  a.mode = "prep";
  a.intervalQueue = buildIntervalQueue(ex);
  a.intervalIdx = 0;
  a.sideCueFired = false;
  a.timerTotal = PREP_SECONDS;
  a.timerElapsed = 0;
  a.timerSince = performance.now();
  a.repPhaseStartedAt = null;
  a.lastBeepSec = Math.min(6, PREP_SECONDS);
  a.paused = false;
  warmAudioEngine();
  resumeSessionClock(a);
  playerDialog.dataset.phase = "prep";
}

function syncActivePlayerSessionBlocks(a = activePlayer) {
  if (!a?.session?.blocks || !Array.isArray(a.exercises)) return;
  a.session = {
    ...a.session,
    blocks: a.session.blocks.map((b, bIdx) => {
      if (includedBlocks[bIdx] === false) return b;
      const blockExercises = a.exercises
        .filter((st) => (st?.idx ?? 1) === bIdx)
        .map(({ block: _block, idx: _idx, ...rest }) => ({ ...rest }));
      return { ...b, exercises: blockExercises };
    }),
  };
}

function applyLivePlayerSwap(origId, targetId, { overrideEx = null, blockIdx = null, inBlockIdx = null } = {}) {
  if (!activePlayer) return { nextEx: null, targetId };
  const cur = activePlayer.exercises[activePlayer.i];
  if (!cur) return { nextEx: null, targetId };
  const baseOrigId = cur?.originalId || cur?.id || origId;
  const resolvedTargetId = targetId === "__reset__" ? baseOrigId : targetId;
  const activeGearSet = new Set(getEffectiveSessionGear());
  const targetMeta = overrideEx || getExerciseById(resolvedTargetId);
  const targetForGearCheck = overrideEx
    ? { ...(getExerciseById(overrideEx.id) || {}), ...overrideEx }
    : targetMeta;
  if (!targetForGearCheck || !isExerciseCompatibleWithGear(targetForGearCheck, activeGearSet)) {
    syncActivePlayerSessionBlocks(activePlayer);
    notice("Requires disabled equipment.");
    return { nextEx: cur, targetId, blockedByGear: true };
  }
  const adapted = overrideEx ? null : getAdaptiveSession();
  const blockExercises = adapted?.blocks?.[cur.idx]?.exercises || [];

  const findReplacement = (station) => {
    if (overrideEx) {
      const next = {
        ...overrideEx,
        block: station.block,
        idx: station.idx,
        originalId: baseOrigId,
        swapped: targetId !== "__reset__",
      };
      if (station.round != null) next.round = station.round;
      else delete next.round;
      if (station.rounds != null) next.rounds = station.rounds;
      else delete next.rounds;
      if (station.superset != null) next.superset = station.superset;
      else delete next.superset;
      return next;
    }
    const exact = blockExercises.find(
      (item) =>
        (item.originalId || item.id) === baseOrigId &&
        (station.round == null || item.round === station.round) &&
        (station.superset == null || item.superset === station.superset),
    );
    if (exact) return { ...exact, block: station.block, idx: station.idx };
    const byOrig =
      blockExercises.find((item) => (item.originalId || item.id) === baseOrigId) ||
      blockExercises.find((item) => item.id === resolvedTargetId);
    if (byOrig) return { ...byOrig, block: station.block, idx: station.idx };
    const meta = getExerciseById(resolvedTargetId);
    const activeGear = getEffectiveSessionGear();
    const boardName =
      (resolveBoardModel(station?.gear) || preferredBoardModel()) === "2000"
        ? "Beastmaker 2000"
        : "Beastmaker 1000";
    if (!meta) {
      return {
        ...station,
        originalId: baseOrigId,
        swapped: targetId !== "__reset__",
      };
    }
    let nextFallback = applySwappedExerciseMeta(
      station,
      meta,
      boardName,
      state.profile.climbingGrade || "7a",
      state.profile.benchmarks.bodyweightKg || 70,
      {
        effortId: sessionEffort || "standard",
        inventory: state.profile.inventory,
        activeEquipment: activeGear,
        allowVest: station.idx === 1 && ["climb", "run", "cali"].includes(sessionPlanId),
      },
    );
    const parsedFallback = parseSetsAndTargetsFromDose(nextFallback);
    const fallbackEx = {
      ...nextFallback,
      targetSets: parsedFallback.targetSets ?? station.targetSets,
      targetReps: parsedFallback.targetReps !== undefined ? parsedFallback.targetReps : null,
      targetHoldSec: parsedFallback.targetHoldSec !== undefined ? parsedFallback.targetHoldSec : null,
      restSec: parsedFallback.restSec ?? station.restSec,
      pattern: parsedFallback.profile?.pattern || EXERCISE_PROFILES[meta.id]?.pattern || station.pattern,
      ...(nextFallback.recommendedLoadKg != null ? { targetLoadKg: nextFallback.recommendedLoadKg } : {}),
      alternatives: buildAlternatives(
        meta.id,
        activeGear,
        Number(checkIn?.soreness?.fingers || 0) >= 2,
      ),
      originalId: baseOrigId,
      swapped: targetId !== "__reset__",
    };
    delete fallbackEx.coachSwappedFrom;
    return fallbackEx;
  };

  const remainingIndices = [];
  for (let idx = activePlayer.i; idx < activePlayer.exercises.length; idx++) {
    const st = activePlayer.exercises[idx];
    if (st.idx !== cur.idx) continue;
    if ((st.originalId || st.id) !== baseOrigId) continue;
    const hasLogged = (activePlayer.setsByIdx[idx] || []).some((s) => s?.logged);
    if (idx === activePlayer.i || !hasLogged) remainingIndices.push(idx);
  }

  const matchingAdapted = blockExercises.filter(
    (item) => (item.originalId || item.id) === baseOrigId,
  );
  const wasDeduplicated =
    remainingIndices.length > 1 &&
    matchingAdapted.length === 1 &&
    matchingAdapted[0].round == null &&
    matchingAdapted[0].superset == null;
  const wasUnDeduplicated =
    remainingIndices.length === 1 &&
    cur.round == null &&
    cur.superset == null &&
    matchingAdapted.length > 1 &&
    matchingAdapted.some((item) => item.round != null || item.superset != null);

  if (overrideEx) {
    const targetBlockIdx = blockIdx ?? cur.idx;
    const blkList = activePlayer.session?.blocks?.[targetBlockIdx]?.exercises;
    if (Array.isArray(blkList)) {
      const remainingRoundKeys = new Set(
        remainingIndices.map((idx) => `${activePlayer.exercises[idx]?.round ?? ""}|${activePlayer.exercises[idx]?.superset ?? ""}`),
      );
      const minBIdx = inBlockIdx ?? 0;
      for (let bExIdx = 0; bExIdx < blkList.length; bExIdx++) {
        const blkItem = blkList[bExIdx];
        if (!blkItem) continue;
        const isExactCur = inBlockIdx != null && bExIdx === inBlockIdx;
        const itemKey = `${blkItem.round ?? ""}|${blkItem.superset ?? ""}`;
        const matchesRemaining =
          bExIdx >= minBIdx &&
          (blkItem.originalId || blkItem.id) === baseOrigId &&
          remainingRoundKeys.has(itemKey);
        if (isExactCur || matchesRemaining) {
          const synced = {
            ...overrideEx,
            originalId: baseOrigId,
            swapped: targetId !== "__reset__",
          };
          if (blkItem.round != null) synced.round = blkItem.round;
          else delete synced.round;
          if (blkItem.rounds != null) synced.rounds = blkItem.rounds;
          else delete synced.rounds;
          if (blkItem.superset != null) synced.superset = blkItem.superset;
          else delete synced.superset;
          blkList[bExIdx] = synced;
          if (targetId !== "__reset__") {
            const ovKey = `${targetBlockIdx}:${bExIdx}`;
            coachStationOverrides = {
              ...coachStationOverrides,
              [ovKey]: { ...(coachStationOverrides[ovKey] || {}), replaceId: overrideEx.id },
            };
          }
        }
      }
    }
  } else if (adapted) {
    activePlayer.session = adapted;
  }

  if (wasDeduplicated) {
    const nextCur = findReplacement(cur);
    activePlayer.exercises[activePlayer.i] = nextCur;
    const existingSets = activePlayer.setsByIdx[activePlayer.i] || [];
    const loggedSets = existingSets.filter((s) => s.logged);
    const freshSets = createInitialSetsForExercise(nextCur);
    activePlayer.setsByIdx[activePlayer.i] = loggedSets.length
      ? [...loggedSets, ...freshSets.slice(loggedSets.length)]
      : freshSets;
    activePlayer.autoreg[activePlayer.i] = loggedSets.length
      ? evaluateSetAutoregulation(nextCur, loggedSets)
      : null;

    const dropIndices = new Set(remainingIndices.slice(1));
    activePlayer.exercises = activePlayer.exercises.filter((_, idx) => !dropIndices.has(idx));
    activePlayer.setsByIdx = activePlayer.setsByIdx.filter((_, idx) => !dropIndices.has(idx));
    activePlayer.autoreg = activePlayer.autoreg.filter((_, idx) => !dropIndices.has(idx));
  } else if (wasUnDeduplicated) {
    const restoredItems = matchingAdapted.map((item) => ({
      ...item,
      block: cur.block,
      idx: cur.idx,
    }));
    const existingSets = activePlayer.setsByIdx[activePlayer.i] || [];
    const loggedSets = existingSets.filter((s) => s.logged);
    const restoredSets = restoredItems.map((item, k) => {
      if (k === 0 && loggedSets.length) {
        const freshFirst = createInitialSetsForExercise(item);
        return [...loggedSets, ...freshFirst.slice(loggedSets.length)];
      }
      return createInitialSetsForExercise(item);
    });
    const restoredAutoreg = restoredItems.map((item, k) =>
      k === 0 && loggedSets.length ? evaluateSetAutoregulation(item, loggedSets) : null,
    );
    activePlayer.exercises.splice(activePlayer.i, 1, ...restoredItems);
    activePlayer.setsByIdx.splice(activePlayer.i, 1, ...restoredSets);
    activePlayer.autoreg.splice(activePlayer.i, 1, ...restoredAutoreg);
  } else {
    for (const idx of remainingIndices) {
      const st = activePlayer.exercises[idx];
      const updatedEx = findReplacement(st);
      activePlayer.exercises[idx] = updatedEx;
      const existingSets = activePlayer.setsByIdx[idx] || [];
      const loggedSets = existingSets.filter((s) => s.logged);
      const freshSets = createInitialSetsForExercise(updatedEx);
      activePlayer.setsByIdx[idx] = loggedSets.length
        ? [...loggedSets, ...freshSets.slice(loggedSets.length)]
        : freshSets;
      activePlayer.autoreg[idx] = loggedSets.length
        ? evaluateSetAutoregulation(updatedEx, loggedSets)
        : null;
    }
  }

  syncActivePlayerSessionBlocks(activePlayer);
  delete activePlayer.editingSetIdx;
  const nextEx = activePlayer.exercises[activePlayer.i];
  initPrepPhase();
  savePlayerDraft();
  renderPlayerScreen();
  return { nextEx, targetId };
}

function getNextPlayableStationIdx(a = activePlayer) {
  if (!a) return null;
  const nextIdx = a.i + 1;
  return nextIdx < a.exercises.length ? nextIdx : null;
}

function shouldShowWarmupWarning(a = activePlayer, ex = a?.exercises?.[a?.i]) {
  if (!a || !ex || a.warmupWarnDismissed) return false;
  if (ex.idx !== 1 || !ex.gear?.startsWith("Beastmaker")) return false;
  return Boolean(a.warmupSkipped || !includedBlocks[0] || a.accumulated < 300);
}

function getPlannedStationRestSec(ex, auto) {
  const raw = auto?.nextSetTarget?.restSec ?? ex?.restSec ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.max(10, Math.round(n)) : 0;
}

function initReadyPhase() {
  const a = activePlayer;
  if (!a) return;
  const ex = a.exercises[a.i];
  const queue = buildIntervalQueue(ex);
  delete a.restReturnMode;
  delete a.restAdvanceAfter;
  delete a.restNextName;
  if (isRepBasedExercise(ex)) {
    initWorkPhase();
    return;
  }
  a.mode = "ready";
  a.intervalQueue = queue;
  a.intervalIdx = 0;
  a.sideCueFired = false;
  a.timerTotal = queue ? queue[0].duration : getPlannedWorkSeconds(ex);
  a.timerElapsed = 0;
  a.timerSince = performance.now();
  a.lastBeepSec = Math.min(6, Math.ceil(a.timerTotal));
  a.paused = true;
  playerDialog.dataset.phase = "ready";
}

function activateNextStationReady() {
  const a = activePlayer;
  if (!a) return;
  const prevIdx = a.i;
  const nextIdx = getNextPlayableStationIdx(a);
  if (nextIdx == null) {
    renderDebriefScreen();
    return;
  }
  a.skippedBoard = nextIdx > prevIdx + 1;
  a.i = nextIdx;
  delete a.editingSetIdx;
  initReadyPhase();
  savePlayerDraft();
  renderPlayerScreen();
  playerDialog.scrollTop = 0;
}

function completeCurrentStation({ alreadyRested = false } = {}) {
  const a = activePlayer;
  if (!a) return;
  const nextIdx = getNextPlayableStationIdx(a);
  if (nextIdx == null) {
    playChime("complete");
    if (isRepBasedExercise(a.exercises[a.i])) {
      a.mode = "reps";
      a.paused = true;
      playerDialog.dataset.phase = "reps";
      updateStageBottomUI();
      updateTimerControlsUI();
      updateIntervalHudUI();
      return;
    }
    a.timerElapsed = a.timerTotal;
    a.paused = true;
    freezeSessionClock(a);
    a.mode = "done";
    playerDialog.dataset.phase = "done";
    updateTimerUI();
    updateTimerControlsUI();
    updatePauseBtnUI();
    return;
  }
  const plannedRest = alreadyRested ? 0 : getPlannedStationRestSec(a.exercises[a.i], a.autoreg[a.i]);
  if (plannedRest > 0) {
    playChime("rest");
    startRestTimer(plannedRest, {
      advanceAfter: true,
      nextStationName: a.exercises[nextIdx]?.name || "",
    });
  } else {
    playChime("complete");
    activateNextStationReady();
  }
}

function isRepBasedExercise(ex) {
  if (!ex) return false;
  const ivMode = ex.intervals?.mode;
  if (ivMode && ["repeater", "hang", "emom", "tabata", "amrap"].includes(ivMode)) return false;
  if (ex.targetHoldSec != null && ex.targetReps == null) return false;
  if (ex.targetReps != null) return true;
  return EXERCISE_PROFILES[ex.id]?.unit === "reps";
}

function getActiveSetInfo(a, e) {
  const sets = a.setsByIdx[a.i] || [];
  const nextUnloggedIdx = sets.findIndex((s) => !s.logged);
  const activeSetIdx = nextUnloggedIdx >= 0 ? nextUnloggedIdx : Math.max(0, sets.length - 1);
  return { sets, activeSetIdx, activeSet: sets[activeSetIdx] };
}

function getEditingSetInfo(a, e) {
  const { sets, activeSetIdx, activeSet } = getActiveSetInfo(a, e);
  const editIdx =
    Number.isInteger(a?.editingSetIdx) && a.editingSetIdx >= 0 && a.editingSetIdx < sets.length
      ? a.editingSetIdx
      : activeSetIdx;
  return { sets, activeSetIdx, activeSet, editIdx, editSet: sets[editIdx] };
}

function renderPlayerNextInnerHTML(isLast) {
  return isLast
    ? `${icon("checkCircle", 15)} <span>Finish &amp; debrief</span>`
    : `${icon("arrow", 17)}<span class="sr">Next station</span>`;
}

function renderStageBottomHTML(a, e) {
  if (a.mode === "reps") {
    const { sets, activeSetIdx, activeSet } = getActiveSetInfo(a, e);
    const targetReps = activeSet?.reps ?? e.targetReps ?? 8;
    return `
      <div class="rep-target-panel" role="region" aria-label="Repetition target">
        <div class="rep-target-top">
          <div class="rep-target-value">${targetReps} <small>${e.alternating ? "TOTAL · ALTERNATING" : `REPS${e.bothSides ? "/SIDE" : ""}`}</small></div>
          <span class="timer-phase">SET ${activeSetIdx + 1} OF ${sets.length}</span>
        </div>
        <span class="help">${activeSet?.loadKg != null && activeSet.loadKg !== 0 ? `${activeSet.loadKg > 0 ? `+${activeSet.loadKg}` : activeSet.loadKg} kg · ` : ""}${e.bothSides ? "Swap sides (L + R) · " : e.alternating ? "Alternating sides · " : ""}Target RPE ${activeSet?.rpe ?? e.targetRpe ?? 7}</span>
      </div>
      <div class="timer-controls">
        ${renderTimerControlsHTML(a, e)}
      </div>`;
  }
  const total = Math.max(1, a.timerTotal);
  const rem = Math.max(0, Math.ceil(total - currentTimerElapsed()));
  const progress = Math.max(0, Math.min(1, rem / total));
  const step = a.mode === "work" ? currentIntervalStep(a) : null;
  const ringMode =
    a.mode === "ready"
      ? "work"
      : a.mode === "work" && step
        ? step.ringMode
        : a.mode;
  return `
    <div class="radial-timer">
      ${timerRingSVG(progress, ringMode)}
      <div class="timer-readout">
        <span class="timer-phase">${a.mode === "ready" ? "READY" : a.mode === "prep" ? "GET READY" : a.mode === "rest" ? "REST" : a.mode === "done" ? "COMPLETE" : step ? step.phaseLabel : "WORK"}</span>
        <span class="timer-digits" role="timer" aria-label="Timer countdown">${a.mode === "prep" ? String(rem) : fmtClock(rem)}</span>
      </div>
    </div>
    <div class="timer-controls">
      ${renderTimerControlsHTML(a, e)}
    </div>`;
}

function updateStageBottomUI() {
  if (!activePlayer) return;
  const bottom = $(".stage-hud-bottom", playerDialog);
  if (!bottom) return;
  const ex = activePlayer.exercises[activePlayer.i];
  bottom.innerHTML = renderStageBottomHTML(activePlayer, ex);
}

function renderTimerControlsHTML(a, e) {
  if (a.mode === "reps") {
    const { sets, activeSetIdx } = getActiveSetInfo(a, e);
    const allLogged = sets.length > 0 && sets.every((s) => s.logged);
    const isLastStation = a.i === a.exercises.length - 1;
    const ctaLabel = allLogged ? "All sets logged" : `Log Set ${activeSetIdx + 1}`;
    const primaryBtn = allLogged
      ? `<button type="button" class="primary accent-cta stage-start-btn ${isLastStation ? "" : "icon-only-ctrl"}" data-action="player-next" aria-label="${isLastStation ? "Finish and debrief" : "Next station"}" title="${isLastStation ? "Finish & debrief" : "Next station"}">${renderPlayerNextInnerHTML(isLastStation)}</button>`
      : `<button type="button" class="primary accent-cta stage-start-btn" data-action="log-active-set">${icon("check", 14)} ${ctaLabel}</button>`;
    return `${primaryBtn}<button type="button" class="tiny-btn stage-rest-btn" data-action="start-rest">Rest ${e?.restSec || 60}s</button>`;
  }
  const pauseLabel = a.paused ? "Resume" : "Pause";
  const pauseBtn = `<button type="button" class="neutral icon-only-ctrl" data-action="player-pause" aria-label="${pauseLabel} timer" title="${pauseLabel}">${icon(a.paused ? "play" : "pause", 16)}<span class="sr">${pauseLabel}</span></button>`;
  if (a.mode === "ready") {
    return `<button type="button" class="primary accent-cta stage-start-btn" data-action="start-station">${icon("play", 14)} Start</button>`;
  }
  if (a.mode === "prep") {
    return `${pauseBtn}<button type="button" class="tiny-btn" data-action="skip-prep">Start now</button>`;
  }
  if (a.mode === "rest") {
    const skipLabel = a.restAdvanceAfter ? "Next station" : "Skip rest";
    return `${pauseBtn}<button type="button" class="tiny-btn" data-action="rest-plus">+15s</button><button type="button" class="tiny-btn icon-only-ctrl" data-action="rest-skip" aria-label="${skipLabel}" title="${skipLabel}">${icon("skip", 16)}<span class="sr">${skipLabel}</span></button>`;
  }
  if (a.mode === "done") {
    return `<button type="button" class="tiny-btn stage-rest-btn" data-action="start-rest">Rest ${e?.restSec || 60}s</button><button type="button" class="tiny-btn" data-action="interval-reset">${icon("refresh", 12)} Restart</button>`;
  }
  const restBtn = `<button type="button" class="tiny-btn stage-rest-btn" data-action="start-rest">Rest ${e?.restSec || 60}s</button>`;
  const intervalBtns = a.intervalQueue
    ? `<button type="button" class="tiny-btn icon-only-ctrl" data-action="interval-skip" aria-label="Next interval" title="Next interval">${icon("skip", 16)}<span class="sr">Next interval</span></button><button type="button" class="tiny-btn icon-only-ctrl" data-action="interval-reset" aria-label="Reset interval" title="Reset interval">${icon("refresh", 14)}<span class="sr">Reset</span></button>`
    : "";
  return `${pauseBtn}${restBtn}${intervalBtns}`;
}

function updateTimerControlsUI() {
  if (!activePlayer) return;
  const controls = $(".timer-controls", playerDialog);
  if (!controls) return;
  const ex = activePlayer.exercises[activePlayer.i];
  controls.innerHTML = renderTimerControlsHTML(activePlayer, ex);
}

function updateIntervalHudUI() {
  if (!activePlayer) return;
  const hud = $("#player-interval-hud", playerDialog);
  const statusEl = $("#player-timer-status", playerDialog);
  const info = getIntervalHudState(activePlayer);
  if (hud) {
    hud.dataset.subphase = info.subphase;
    hud.textContent = info.hudText;
    hud.hidden = !info.hudText;
  }
  if (statusEl && info.statusText && statusEl.textContent !== info.statusText) {
    statusEl.textContent = info.statusText;
  }
}

function startPrepPhase() {
  if (!activePlayer) return;
  initPrepPhase();
  const wantsReps = activePlayer.mode === "reps";
  if ((wantsReps && !$(".rep-target-panel", playerDialog)) || (!wantsReps && !$(".radial-timer", playerDialog))) {
    updateStageBottomUI();
  }
  updateTimerUI();
  updateTimerControlsUI();
  updatePauseBtnUI();
  updateIntervalHudUI();
}

function startWorkPhase() {
  if (!activePlayer) return;
  initWorkPhase();
  const wantsReps = activePlayer.mode === "reps";
  if ((wantsReps && !$(".rep-target-panel", playerDialog)) || (!wantsReps && !$(".radial-timer", playerDialog))) {
    updateStageBottomUI();
  }
  updateTimerUI();
  updateTimerControlsUI();
  updatePauseBtnUI();
  updateIntervalHudUI();
}

function startRestTimer(seconds, { advanceAfter = false, nextStationName = "" } = {}) {
  if (!activePlayer) return;
  const dur = Math.max(10, Math.round(seconds || 60));
  if (activePlayer.mode === "reps" && activePlayer.repPhaseStartedAt) {
    activePlayer.accumulated += Math.max(0, Math.min(300, (performance.now() - activePlayer.repPhaseStartedAt) / 1000));
    activePlayer.repPhaseStartedAt = null;
  } else if (activePlayer.mode === "work" || activePlayer.mode === "rest") {
    activePlayer.accumulated += Math.min(currentTimerElapsed(), activePlayer.timerTotal);
  }
  if (activePlayer.mode !== "rest") {
    activePlayer.restReturnMode = activePlayer.mode;
  }
  activePlayer.restAdvanceAfter = Boolean(advanceAfter);
  activePlayer.restNextName = nextStationName || "";
  activePlayer.mode = "rest";
  activePlayer.timerTotal = dur;
  activePlayer.timerElapsed = 0;
  activePlayer.timerSince = performance.now();
  activePlayer.lastBeepSec = Math.min(6, Math.ceil(dur));
  activePlayer.paused = false;
  warmAudioEngine();
  playerDialog.dataset.phase = "rest";
  updateStageBottomUI();
  updateTimerUI();
  updateTimerControlsUI();
  updatePauseBtnUI();
}

function resumeWorkFromRest(paused = false) {
  const a = activePlayer;
  if (!a) return;
  const returnMode = a.restReturnMode;
  delete a.restReturnMode;
  delete a.restAdvanceAfter;
  delete a.restNextName;
  const curEx = a.exercises[a.i];
  if (isRepBasedExercise(curEx) || returnMode === "reps") {
    initWorkPhase();
    updateStageBottomUI();
    updateIntervalHudUI();
    return;
  }
  if (returnMode === "ready") {
    initReadyPhase();
    updateStageBottomUI();
    return;
  }
  if (returnMode === "prep" || returnMode === "done") {
    initPrepPhase();
    a.paused = paused;
    updateStageBottomUI();
    return;
  }
  if (!a.intervalQueue?.length) {
    initWorkPhase();
    a.paused = paused;
    updateStageBottomUI();
    return;
  }
  let idx = Math.max(0, Math.min(a.intervalQueue.length - 1, a.intervalIdx || 0));
  if (a.intervalQueue[idx]?.kind !== "work") {
    if (idx + 1 < a.intervalQueue.length) idx += 1;
    else {
      initWorkPhase();
      a.paused = paused;
      return;
    }
  }
  const step = a.intervalQueue[idx];
  a.mode = "work";
  a.intervalIdx = idx;
  a.sideCueFired = false;
  a.timerTotal = step.duration;
  a.timerElapsed = 0;
  a.timerSince = performance.now();
  a.lastBeepSec = Math.min(6, Math.ceil(step.duration));
  a.paused = paused;
  playerDialog.dataset.phase = "work";
}

function advanceIntervalStep() {
  const a = activePlayer;
  if (!a?.intervalQueue?.length || a.mode === "done") return false;
  const curStep = currentIntervalStep(a);
  if (curStep) {
    a.accumulated += Math.min(currentTimerElapsed(), curStep.duration);
  }
  if (a.intervalIdx + 1 < a.intervalQueue.length) {
    a.intervalIdx += 1;
    const nextStep = currentIntervalStep(a);
    a.timerTotal = nextStep.duration;
    a.timerElapsed = 0;
    a.timerSince = performance.now();
    a.sideCueFired = false;
    a.lastBeepSec = Math.min(6, Math.ceil(nextStep.duration));
    a.paused = false;
    if (nextStep.kind === "work") playChime("go");
    else if (nextStep.kind === "switch") triggerSwapSidesCue("Switch to the other side");
    else playChime("rest");
    updateTimerUI();
    updateTimerControlsUI();
    return true;
  }
  const endedOnRest = curStep?.kind === "rest";
  completeCurrentStation({ alreadyRested: endedOnRest });
  return false;
}

function stopPlayer() {
  clearInterval(playerTimerId);
  playerTimerId = null;
  clearSwapSidesNotice();
  clearPlayer3D();
  activePlayer = null;
  releaseScreenWakeLock();
}

function updateTimerUI() {
  if (!activePlayer) return;
  playerDialog.dataset.phase = activePlayer.mode;
  const digits = $(".timer-digits", playerDialog);
  const phaseEl = $(".timer-phase", playerDialog);
  const ringWrap = $(".radial-timer", playerDialog);
  if (!digits || !ringWrap) {
    updateIntervalHudUI();
    return;
  }

  const total = Math.max(1, activePlayer.timerTotal);
  const rem = Math.max(0, Math.ceil(total - currentTimerElapsed()));
  const progress = Math.max(0, Math.min(1, rem / total));
  const text = activePlayer.mode === "prep" ? String(rem) : fmtClock(rem);
  const step = activePlayer.mode === "work" ? currentIntervalStep(activePlayer) : null;

  if (digits.textContent !== text) digits.textContent = text;
  if (phaseEl) {
    phaseEl.textContent =
      activePlayer.mode === "ready"
        ? "READY"
        : activePlayer.mode === "prep"
          ? "GET READY"
          : activePlayer.mode === "rest"
            ? "REST"
            : activePlayer.mode === "done"
              ? "COMPLETE"
              : step
                ? step.phaseLabel
                : "WORK";
  }
  const svg = $(".timer-ring-svg", ringWrap);
  if (svg) {
    svg.dataset.mode =
      activePlayer.mode === "ready"
        ? "work"
        : activePlayer.mode === "work" && step
          ? step.ringMode
          : activePlayer.mode;
    const arc = $(".timer-arc", svg);
    if (arc) {
      const c = 2 * Math.PI * TIMER_RING_RADIUS;
      arc.setAttribute("stroke-dashoffset", (c * (1 - progress)).toFixed(2));
    }
  }
  updateIntervalHudUI();
}

function tickPlayer() {
  if (
    !activePlayer ||
    activePlayer.mode === "ready" ||
    activePlayer.mode === "reps" ||
    activePlayer.mode === "done" ||
    activePlayer.mode === "debrief" ||
    activePlayer.mode === "summary"
  ) {
    return;
  }
  const elapsed = currentTimerElapsed();
  const rem = Math.max(0, Math.ceil(activePlayer.timerTotal - elapsed));
  const step = activePlayer.mode === "work" ? currentIntervalStep(activePlayer) : null;

  const curEx = activePlayer.exercises?.[activePlayer.i];
  const needsMidpointSwap =
    (step?.perSideMidpoint && elapsed >= step.duration / 2) ||
    (!step && activePlayer.mode === "work" && curEx?.bothSides && activePlayer.timerTotal >= 6 && elapsed >= activePlayer.timerTotal / 2);
  if (needsMidpointSwap && !activePlayer.sideCueFired && !activePlayer.paused) {
    activePlayer.sideCueFired = true;
    triggerSwapSidesCue("Halfway — switch sides");
  }

  updateTimerUI();

  const isCountdownPhase =
    activePlayer.mode === "prep" ||
    activePlayer.mode === "rest" ||
    (activePlayer.mode === "work" && activePlayer.timerTotal >= 5);
  if (
    !activePlayer.paused &&
    isCountdownPhase &&
    rem > 0 &&
    rem <= 5 &&
    rem < activePlayer.lastBeepSec
  ) {
    activePlayer.lastBeepSec = rem;
    playVoiceCue(String(rem), "tick");
  }

  if (rem === 0 && !activePlayer.paused) {
    activePlayer.timerElapsed = activePlayer.timerTotal;
    const prevMode = activePlayer.mode;
    if (prevMode === "prep") {
      playChime("go");
      startWorkPhase();
    } else if (prevMode === "rest") {
      activePlayer.accumulated += activePlayer.timerTotal;
      if (activePlayer.restAdvanceAfter) {
        playChime("go");
        activateNextStationReady();
        notice("Rest complete — press Start when ready!");
      } else {
        playChime("rest");
        resumeWorkFromRest(true);
        updateTimerUI();
        updateTimerControlsUI();
        updatePauseBtnUI();
        notice("Rest complete — ready for next set!");
      }
    } else if (step) {
      advanceIntervalStep();
    } else {
      activePlayer.accumulated += activePlayer.timerTotal;
      completeCurrentStation({ alreadyRested: false });
    }
  }
}

const RPE_DIAL_VALUES = [
  1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10,
];

function rpeEffortCopy(val) {
  const n = Number(val) || 7.5;
  if (n <= 3) return "Easy · Warm";
  if (n <= 6) return "Mod · 4+ RIR";
  if (n <= 7.5) return "Target · ~3 RIR";
  if (n <= 8.5) return "Hard · ~2 RIR";
  if (n < 10) return "Grind · ≤1 RIR";
  return "Max · 0 RIR";
}

function buildDoseDialValues(isHold, currentVal, targetVal) {
  const cur = Math.max(0, Math.round(Number(currentVal) || 0));
  const tgt = Math.max(0, Math.round(Number(targetVal) || (isHold ? 20 : 8)));
  if (!isHold) {
    const hi = Math.min(120, Math.max(25, tgt + 12, cur + 8));
    return Array.from({ length: hi + 1 }, (_, idx) => idx);
  }
  const hiHold = Math.max(tgt, cur);
  if (hiHold <= 30) {
    const cap = Math.max(30, hiHold + 10);
    return Array.from({ length: cap + 1 }, (_, idx) => idx);
  }
  const set = new Set([0, 5, 10, 15, 20, 25, 30, cur, tgt]);
  const cap = Math.min(300, Math.max(90, Math.ceil((hiHold + 30) / 5) * 5));
  for (let s = 35; s <= cap; s += 5) set.add(s);
  return [...set].sort((x, y) => x - y);
}

function buildLoadDialValues(currentKg, targetKg, { minZero = false } = {}) {
  const cur = Math.round((Number(currentKg) || 0) * 2) / 2;
  const tgt = Math.round((Number(targetKg) || 0) * 2) / 2;
  const lo = minZero
    ? 0
    : Math.min(-15, Math.floor((Math.min(cur, tgt) - 7.5) / 2.5) * 2.5);
  const hi = Math.max(40, Math.ceil((Math.max(cur, tgt) + 15) / 2.5) * 2.5);
  const set = new Set([minZero ? Math.max(0, cur) : cur, minZero ? Math.max(0, tgt) : tgt]);
  for (let w = lo; w <= hi + 0.001; w += 2.5) {
    set.add(Math.round(w * 2) / 2);
  }
  return [...set].sort((x, y) => x - y);
}

function toggleClassSafe(el, cls, forceOn) {
  if (!el) return;
  if (forceOn) {
    if (typeof el.classList?.add === "function") el.classList.add(cls);
    else {
      const cur = new Set((el.getAttribute("class") || "").split(/\s+/).filter(Boolean));
      cur.add(cls);
      el.setAttribute("class", [...cur].join(" "));
    }
  } else if (typeof el.classList?.remove === "function") {
    el.classList.remove(cls);
  } else {
    const next = (el.getAttribute("class") || "")
      .split(/\s+/)
      .filter((c) => c && c !== cls)
      .join(" ");
    el.setAttribute("class", next);
  }
}

function renderTelemetryDialHTML({
  setIdx,
  field,
  label,
  subLabel,
  unit,
  value,
  targetValue,
  values,
  isRpe = false,
  isLoad = false,
  minZero = false,
}) {
  const numVal = Number(value) || 0;
  const zoneAttr = isRpe ? ` data-rpe-zone="${rpeZone(numVal)}"` : "";
  const minVal = values[0] ?? 0;
  const maxVal = values[values.length - 1] ?? 10;
  const stepAttr = isRpe
    ? `data-rpe-step="${setIdx}:-0.5"`
    : `data-step="${setIdx}:${field}:-1"`;
  const stepPlusAttr = isRpe
    ? `data-rpe-step="${setIdx}:0.5"`
    : `data-step="${setIdx}:${field}:1"`;

  const readoutHTML = isRpe
    ? `<strong class="dial-rpe-readout tabular" data-rpe-readout="${setIdx}"${zoneAttr}>RPE ${numVal}</strong>`
    : `<span class="dial-input-cluster"><input type="number" class="dial-readout-input tabular" ${isLoad ? (minZero ? 'min="0" step="0.5"' : 'step="0.5"') : 'min="0" max="300"'} data-input="${setIdx}:${field}" value="${numVal}" aria-label="Set ${setIdx + 1} ${escapeHtml(label)}" /><span class="dial-unit">${escapeHtml(unit)}</span></span>`;

  const ticksHTML = values
    .map((v) => {
      const selected = Math.abs(v - numVal) < 0.01;
      const isTarget = targetValue != null && Math.abs(v - Number(targetValue)) < 0.01;
      const isWhole = Math.abs(v - Math.round(v)) < 0.01;
      const disp = isLoad && !minZero && v > 0 ? `+${v}` : String(v);
      return `<button type="button" class="dial-tick${selected ? " is-selected" : ""}${isTarget ? " is-target" : ""}${isWhole ? " is-major" : " is-minor"}" data-dial-pick="${setIdx}:${field}:${v}"${isRpe ? ` data-rpe-zone="${rpeZone(v)}"` : ""} tabindex="-1" aria-label="${escapeHtml(label)} ${disp}"><span class="dial-tick-num tabular">${disp}</span><span class="dial-tick-mark" aria-hidden="true"></span></button>`;
    })
    .join("");

  return `
    <div class="telemetry-dial" data-dial-channel="${field}"${zoneAttr}>
      <div class="dial-head">
        <div class="dial-title-group">
          <span class="dial-label">${escapeHtml(label)}</span>
          ${subLabel ? `<span class="dial-sub">${escapeHtml(subLabel)}</span>` : ""}
        </div>
        <div class="dial-readout"${zoneAttr}>${readoutHTML}</div>
      </div>
      <div class="dial-bezel"${zoneAttr}>
        <button type="button" class="dial-step-btn" ${stepAttr} aria-label="Decrease ${escapeHtml(label)}">${icon("minus", 13)}</button>
        <div class="dial-stage">
          <div class="dial-reticle" aria-hidden="true"></div>
          <div
            class="dial-viewport"
            data-dial-viewport="${setIdx}:${field}"
            role="slider"
            tabindex="0"
            aria-label="Set ${setIdx + 1} ${escapeHtml(label)} wheel"
            aria-valuemin="${minVal}"
            aria-valuemax="${maxVal}"
            aria-valuenow="${numVal}"
            ${isRpe ? `aria-valuetext="RPE ${numVal} out of 10"` : ""}
          >${ticksHTML}</div>
        </div>
        <button type="button" class="dial-step-btn" ${stepPlusAttr} aria-label="Increase ${escapeHtml(label)}">${icon("plus", 13)}</button>
      </div>
    </div>`;
}

function syncDialScrollPositions(root = playerDialog, smooth = false) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const vp of root.querySelectorAll(".dial-viewport")) {
    const selected = vp.querySelector?.(".dial-tick.is-selected");
    if (!selected || typeof vp.scrollTo !== "function" || !(vp.clientWidth > 0)) continue;
    vp._progScrollUntil = Date.now() + (smooth ? 620 : 160);
    const left = Math.max(0, selected.offsetLeft - (vp.clientWidth - selected.offsetWidth) / 2);
    try {
      vp.scrollTo({ left, behavior: smooth ? "smooth" : "instant" });
    } catch {
      vp.scrollLeft = left;
    }
  }
}

function refreshActionControlsUI({ smoothDial = false } = {}) {
  if (!activePlayer) return;
  const ex = activePlayer.exercises[activePlayer.i];
  const controlCol = $(".action-control-col", playerDialog);
  if (controlCol && ex) {
    controlCol.innerHTML = renderActionControlColHTML(activePlayer, ex);
    syncDialScrollPositions(controlCol, smoothDial);
  }
  if (activePlayer.mode === "reps") {
    updateStageBottomUI();
  }
}

function updatePauseBtnUI() {
  const btn = $('[data-action="player-pause"]', playerDialog);
  if (!btn || !activePlayer) return;
  const label = activePlayer.paused ? "Resume" : "Pause";
  btn.setAttribute("aria-label", `${label} timer`);
  btn.setAttribute("title", label);
  btn.innerHTML = `${icon(activePlayer.paused ? "play" : "pause", 16)}<span class="sr">${label}</span>`;
}

function renderActionControlColHTML(a, e) {
  if (!a || !e) return "";
  const { sets, editIdx, editSet } = getEditingSetInfo(a, e);
  const isHold = e.targetHoldSec != null && e.targetReps == null;
  const isPinch = isPinchExercise(e);
  const usesLoad =
    e.targetLoadKg != null ||
    e.recommendedLoadKg != null ||
    Boolean(e.loadEquipment) ||
    e.gear?.startsWith("Beastmaker") ||
    isPinch;
  const discreteLoads = Array.isArray(e.availableLoadsKg) && e.availableLoadsKg.length > 0 ? e.availableLoadsKg : null;
  const auto = a.autoreg[a.i];

  const doseField = isHold ? "holdSec" : "reps";
  const targetDoseVal = isHold ? (e.targetHoldSec ?? 20) : (e.targetReps ?? 8);
  const curDoseVal = isHold ? (editSet?.holdSec ?? targetDoseVal) : (editSet?.reps ?? targetDoseVal);
  const defaultTargetRpe = e.targetRpe ?? (e.idx === 0 ? 3 : e.idx === 2 ? 2 : 7);
  const curRpe = editSet?.rpe ?? defaultTargetRpe;
  const curPain = editSet?.quality === "pain";
  const curLoadKg = editSet?.loadKg ?? 0;
  const targetLoadKg = e.targetLoadKg ?? e.recommendedLoadKg ?? 0;

  return `
        <div class="telemetry-console" data-editing-set="${editIdx}">
          <div class="telemetry-console-head">
            <div class="telemetry-console-title">
              <span class="micro">Set ${editIdx + 1} Telemetry</span>
              <span class="rpe-zone-badge" data-rpe-zone="${curPain ? "max" : rpeZone(curRpe)}">${curPain ? "Joint pain flagged" : rpeEffortCopy(curRpe)}</span>
            </div>
            <div class="telemetry-console-actions">
              <button
                type="button"
                class="pain-flag-btn ${curPain ? "on" : ""}"
                data-set-pain="${editIdx}"
                aria-pressed="${curPain}"
                title="Flag joint pain for Set ${editIdx + 1}"
              >${icon("alert", 13)} <span>Pain</span></button>
              <button type="button" class="tiny-btn" data-action="add-set">${icon("plus", 12)} Add set</button>
            </div>
          </div>

          <div class="telemetry-dials-grid">
            ${renderTelemetryDialHTML({
              setIdx: editIdx,
              field: doseField,
              label: isHold ? (e.bothSides ? "Hold / Side" : "Hold Duration") : e.bothSides ? "Reps / Side" : "Repetitions",
              subLabel: `Target ${targetDoseVal}${isHold ? (e.bothSides ? "s /side" : "s") : ""}`,
              unit: isHold ? "sec" : "reps",
              value: curDoseVal,
              targetValue: targetDoseVal,
              values: buildDoseDialValues(isHold, curDoseVal, targetDoseVal),
            })}

            ${renderTelemetryDialHTML({
              setIdx: editIdx,
              field: "rpe",
              label: "RPE Effort",
              subLabel: `Target RPE ${defaultTargetRpe}`,
              unit: "RPE",
              value: curRpe,
              targetValue: defaultTargetRpe,
              values: RPE_DIAL_VALUES,
              isRpe: true,
            })}
          </div>

          ${
            usesLoad
              ? discreteLoads
                ? `<div class="telemetry-load-panel">
                    <div class="dial-head">
                      <div class="dial-title-group">
                        <span class="dial-label">Added Load</span>
                        <span class="dial-sub">${escapeHtml(e.loadEquipment || e.gear || "Weight")}</span>
                      </div>
                      <div class="mini-stepper load-inline-stepper" aria-label="Added load kg">
                        <button type="button" data-step="${editIdx}:loadKg:-1" aria-label="Decrease load">${icon("minus", 12)}</button>
                        <input type="number" step="0.5" data-input="${editIdx}:loadKg" value="${curLoadKg}" aria-label="Load kg" />
                        <span class="dial-unit">kg</span>
                        <button type="button" data-step="${editIdx}:loadKg:1" aria-label="Increase load">${icon("plus", 12)}</button>
                      </div>
                    </div>
                    <div class="discrete-load-pills" role="group" aria-label="Select weight for set ${editIdx + 1}">
                      ${discreteLoads
                        .map((w) => {
                          const label = e.loadPair ? `2×${Math.round((w / 2) * 2) / 2}` : `${w}`;
                          const active = Math.abs((Number(curLoadKg) || 0) - w) < 0.01;
                          return `<button type="button" class="rpe-pill ${active ? "on" : ""}" data-set-load="${editIdx}:${w}" aria-pressed="${active}">${label} kg</button>`;
                        })
                        .join("")}
                    </div>
                  </div>`
                : renderTelemetryDialHTML({
                    setIdx: editIdx,
                    field: "loadKg",
                    label: isPinch ? "Pinch Weight" : "Added Load",
                    subLabel: isPinch
                      ? targetLoadKg
                        ? `Target ${targetLoadKg} kg`
                        : "Specify block weight"
                      : targetLoadKg
                        ? `Target ${targetLoadKg > 0 ? `+${targetLoadKg}` : targetLoadKg} kg`
                        : "Bodyweight / +kg",
                    unit: "kg",
                    value: curLoadKg,
                    targetValue: targetLoadKg,
                    values: buildLoadDialValues(curLoadKg, targetLoadKg, { minZero: isPinch }),
                    isLoad: true,
                    minZero: isPinch,
                  })
              : ""
          }

          <div class="set-logger" role="list" aria-label="Set-by-set log">
            ${sets
              .map(
                (st, si) => `
              <div class="set-row" role="listitem" data-set-idx="${si}" data-logged="${st.logged ? "true" : "false"}" data-editing="${si === editIdx ? "true" : "false"}">
                <button type="button" class="set-row-select" data-select-set="${si}" aria-pressed="${si === editIdx}" aria-label="Edit Set ${si + 1}">
                  <span class="set-num">SET ${si + 1}</span>
                  <span class="set-summary-pills">
                    <strong class="set-metric-val tabular">${isHold ? `${st.holdSec ?? 0}s` : `${st.reps ?? 0} reps`}${e.bothSides && !isHold ? "/side" : ""}</strong>
                    ${usesLoad && st.loadKg != null && st.loadKg !== 0 ? `<span class="set-load-chip tabular">${isPinch ? `${st.loadKg}` : (st.loadKg > 0 ? `+${st.loadKg}` : st.loadKg)} kg</span>` : ""}
                    <span class="set-rpe-chip tabular" data-rpe-zone="${st.quality === "pain" ? "max" : rpeZone(st.rpe)}">${st.quality === "pain" ? "PAIN !" : `RPE ${st.rpe ?? 7.5}`}</span>
                  </span>
                </button>
                <button type="button" class="set-check" data-log-set="${si}" aria-pressed="${st.logged}" aria-label="Mark set ${si + 1} complete">${icon("check", 16)}</button>
              </div>`,
              )
              .join("")}
          </div>
        </div>

        ${
          auto
            ? `<div class="autoreg-alert" data-status="${auto.status}" role="status">
                <div>
                  <b>${escapeHtml(auto.headline)}</b>
                  <div class="help" style="color:var(--ink-soft);margin-top:2px;">${escapeHtml(auto.adjustment)}</div>
                </div>
                ${
                  auto.status === "stop_pain" && hasAlternatives(e)
                    ? `<button type="button" class="tiny-btn" data-action="player-swap">${icon("swap", 12)} Swap now</button>`
                    : ""
                }
              </div>`
            : ""
        }`;
}

function renderPlayerScreen() {
  const a = activePlayer;
  if (!a) return;
  const e = a.exercises[a.i];
  const last = a.i === a.exercises.length - 1;
  const prevStr = formatPreviousBest(e.previousBest);
  const pct = Math.round(((a.i + 1) / a.exercises.length) * 100);
  const boardModel = resolveBoardModel(e.gear);
  const boardSpec = boardModel ? getBoardHoldSpec(boardModel, e.boardHoldKey || e.id) : null;
  const hud = getIntervalHudState(a);

  playerDialog.dataset.phase = a.mode;
  playerDialog.innerHTML = `
    <div class="player-top">
      <div>
        <span class="micro">Action Mode · Block 0${e.idx + 1} / ${e.block}${e.isCoachBlock ? ` · Round ${e.round} of ${e.rounds}` : e.superset ? ` · Superset ${e.superset} · Round ${e.round}/${e.rounds}` : ""}</span>
        ${
          e.isCoachBlock
            ? `<div class="player-round-ticks" aria-label="Block round progress">
                ${Array.from({ length: e.rounds || 1 }, (_, rIdx) => {
                  const rNum = rIdx + 1;
                  const blockStepsForRound = a.exercises
                    .map((ex, stepIdx) => ({ ex, stepIdx }))
                    .filter(({ ex }) => ex.idx === e.idx && ex.round === rNum);
                  const roundDone =
                    blockStepsForRound.length > 0 &&
                    blockStepsForRound.every(({ stepIdx }) => a.setsByIdx[stepIdx]?.some((s) => s.logged));
                  const glyph = roundDone ? "✓" : rNum === e.round ? "●" : "○";
                  const cls = roundDone ? "done" : rNum === e.round ? "active" : "";
                  return `<span class="round-tick ${cls}">Round ${rNum} ${glyph}</span>`;
                }).join("")}
                ${e.restSecBetweenRounds ? `<span class="spec-badge">Rest ${e.restSecBetweenRounds}s between rounds</span>` : ""}
              </div>`
            : ""
        }
        <h1 id="player-title" tabindex="-1" style="margin:4px 0 2px;">${escapeHtml(e.name)}</h1>
        <span class="help">Station ${a.i + 1} of ${a.exercises.length} · ${escapeHtml(e.gear)}${prevStr ? ` · Last best: ${escapeHtml(prevStr)}` : ""}</span>
        ${fingerSpecsMarkup(e)}
      </div>
      <div class="player-top-actions">
        <div class="player-difficulty-ctrl" role="group" aria-label="Live session difficulty scale">
          <button type="button" class="tiny-btn" data-player-difficulty-delta="-5" aria-label="Decrease difficulty 5%" ${sessionDifficultyScalePct <= -50 ? "disabled" : ""}>−5%</button>
          <span class="micro player-difficulty-val" title="Current difficulty scale">${sessionDifficultyScalePct >= 0 ? "+" : ""}${sessionDifficultyScalePct}%</span>
          <button type="button" class="tiny-btn" data-player-difficulty-delta="5" aria-label="Increase difficulty 5%" ${sessionDifficultyScalePct >= 50 ? "disabled" : ""}>+5%</button>
        </div>
        <button type="button" class="tiny-btn ${playerCoachOpen ? "on" : ""}" data-action="toggle-player-coach" aria-expanded="${playerCoachOpen}">${icon("spark", 12)} Ask Coach</button>
        ${(() => {
          const wl = wakeLockButtonInfo();
          return `<button type="button" class="tiny-btn wakelock-btn ${wl.state === "active" ? "on" : ""}" data-action="toggle-wakelock" data-state="${wl.state}" aria-pressed="${wl.state === "active"}" title="${escapeHtml(wl.title)}"><span class="wakelock-dot" aria-hidden="true"></span><span class="wakelock-label">${escapeHtml(wl.label)}</span></button>`;
        })()}
        ${hasAlternatives(e) ? `<button type="button" class="tiny-btn" data-action="player-swap">${icon("swap", 12)} Swap</button>` : ""}
        <button type="button" class="icon-btn" data-action="toggle-sound" aria-label="${soundEnabled ? "Mute timer chime" : "Enable timer chime"}" title="${soundEnabled ? "Sound on" : "Sound off"}">${icon(soundEnabled ? "volume" : "volumeOff", 16)}</button>
        <button type="button" class="square" data-action="player-close" aria-label="Close session">${icon("close", 16)}</button>
      </div>
    </div>

    <div id="player-coach-slot">${
      playerCoachOpen
        ? `<div class="player-coach-wrap">
            <div class="player-coach-sheet" role="region" aria-label="In-session AI Coach">
              <div class="coach-quick-chips">
                <button type="button" class="coach-chip-btn" data-player-coach-prompt="This hurts a joint, swap to a safer exercise" ${playerCoachBusy ? "disabled" : ""}>Pain — safe swap</button>
                <button type="button" class="coach-chip-btn" data-player-coach-prompt="This feels too hard, scale it down" ${playerCoachBusy ? "disabled" : ""}>Too hard</button>
                <button type="button" class="coach-chip-btn" data-player-coach-prompt="This feels too easy, make it harder" ${playerCoachBusy ? "disabled" : ""}>Too easy</button>
                <button type="button" class="coach-chip-btn" data-player-coach-prompt="Give me a quick form cue for this exercise" ${playerCoachBusy ? "disabled" : ""}>Form cue</button>
              </div>
              <div class="coach-composer">
                <input type="text" id="player-coach-input" placeholder="${playerCoachBusy ? "Coach is adjusting..." : "Ask Coach mid-workout..."}" ${playerCoachBusy ? "disabled" : ""} />
                <button type="button" class="primary" data-action="send-player-coach" ${playerCoachBusy ? "disabled" : ""}>${icon("send", 13)} Ask</button>
              </div>
              ${playerCoachReply ? `<div class="player-coach-reply" role="status">${escapeHtml(playerCoachReply)}</div>` : ""}
            </div>
          </div>`
        : ""
    }</div>

    <div class="session-progress"><i style="width:${pct}%"></i></div>

    ${
      shouldShowWarmupWarning(a, e)
        ? `<div class="autoreg-alert" data-status="ease_off" role="status" style="margin-bottom:12px;">
            <div>
              <b>Warm-up skipped — protect your finger pulleys</b>
              <div class="help" style="color:var(--ink-soft);margin-top:2px;">Ensure fingers and shoulders are warmed up (general movement + light ramp hangs) before loading hard Beastmaker edges.</div>
            </div>
            <button type="button" class="tiny-btn" data-action="dismiss-warmup-warn">Dismiss</button>
          </div>`
        : ""
    }

    <div class="action-layout">
      <div class="action-stage-col">
        <div class="player-stage-wrap">
          <div id="player-3d" class="stage-viewport">${demoSVG(e.id)}</div>
          <div id="player-swap-notice" class="swap-sides-notice" role="status" aria-live="assertive" hidden></div>
          <div class="stage-hud-top">
            <div class="interval-hud" id="player-interval-hud" data-subphase="${escapeHtml(hud.subphase)}"${hud.hudText ? "" : " hidden"}>${escapeHtml(hud.hudText)}</div>
            <button
              type="button"
              class="stage-info-btn"
              data-action="open-stage-info"
              aria-label="Exercise description and target"
              aria-haspopup="dialog"
              title="Exercise target &amp; coaching cues"
            >${icon("info", 22)}</button>
          </div>
          <dialog class="stage-info-dialog" closedby="any" aria-labelledby="stage-info-title">
            <div class="stage-info-sheet">
              <div class="stage-info-head">
                <div>
                  <span class="micro">Target &amp; Form Cue</span>
                  <h2 id="stage-info-title">${escapeHtml(e.name)}</h2>
                </div>
                <button type="button" class="square stage-info-close" data-action="close-stage-info" aria-label="Close exercise description">${icon("close", 18)}</button>
              </div>
              <div class="stage-target-overlay" tabindex="0" role="region" aria-label="Exercise instructions">
                <div class="stage-target-line"><b>Target:</b> ${escapeHtml(e.dose)}${e.bothSides ? " · <b>L+R</b>" : ""}</div>
                <div class="stage-cue-line">${escapeHtml(e.cue)}</div>
                ${e.bothSides ? `<div class="stage-sides-note"><b>Left + Right:</b> Complete the prescribed target cleanly on both sides before advancing.</div>` : ""}
              </div>
            </div>
          </dialog>
          <div class="stage-hud-bottom">
            ${renderStageBottomHTML(a, e)}
          </div>
        </div>
        ${
          boardModel
            ? `<div id="player-board" class="stage-board-wrap">${boardGuideSVG(boardModel, e.boardHoldKey || e.id)}</div>
               ${boardSpec ? `<p class="help board-hold-cue"><b>${escapeHtml(boardSpec.label)}:</b> ${escapeHtml(boardSpec.instruction)}</p>` : ""}`
            : ""
        }
      </div>

      <div class="action-control-col">
        ${renderActionControlColHTML(a, e)}
      </div>
    </div>

    <div class="shortcut-bar" aria-label="Keyboard shortcuts">
      <span><kbd>Space</kbd> Pause / Resume</span>
      <span><kbd>R</kbd> Start Rest</span>
      <span><kbd>←</kbd><kbd>→</kbd> Prev / Next</span>
      <span><kbd>Esc</kbd> Pause Menu</span>
    </div>

    <div class="dialog-actions">
      ${a.i > 0 ? `<button type="button" class="ghost-btn icon-only-ctrl" data-action="player-prev" aria-label="Previous station" title="Previous station">${icon("chevronLeft", 17)}<span class="sr">Previous</span></button>` : ""}
      <button type="button" class="neutral" data-action="skip-block">${icon("skip", 13)} ${e.isCoachBlock ? `Finish ${escapeHtml(e.block)} early` : `Skip ${escapeHtml(blockShort[e.idx] || "block")}`}</button>
      <button type="button" class="primary ${last ? "" : "icon-only-ctrl"}" data-action="player-next" aria-label="${last ? "Finish and debrief" : "Next station"}" title="${last ? "Finish & debrief" : "Next station"}">${renderPlayerNextInnerHTML(last)}</button>
    </div>
    <span class="sr" role="status" id="player-timer-status"></span>`;

  mount3DInto($("#player-3d", playerDialog), e.id, "player", { targetRpe: e.targetRpe });
  updateTimerUI();
  updatePauseBtnUI();
  syncDialScrollPositions(playerDialog, false);
}

function renderDebriefScreen() {
  const a = activePlayer;
  if (!a) return;
  clearPlayer3D();
  freezeSessionClock(a);
  a.mode = "debrief";
  playerDialog.dataset.phase = "done";
  pausePlayer();
  const d = a.debrief;
  const totalSessionSec = Math.round(getSessionElapsedSeconds(a));
  const loggedSetsTotal = a.setsByIdx.reduce(
    (sum, arr) => sum + arr.filter((s) => s.logged).length,
    0,
  );
  const isCondFmt =
    ["circuit", "emom", "amrap", "tabata"].includes(d.format) || Boolean(d.benchmarkName);
  const defaultFinishSec = Math.max(60, totalSessionSec);
  if (isCondFmt && d.format !== "amrap" && d.finishSeconds == null) {
    d.finishSeconds = defaultFinishSec;
  }

  playerDialog.innerHTML = `
    <div class="debrief-view">
      ${dialogHead("Post-session debrief", "player-close")}
      <div>
        <h1 id="player-title" tabindex="-1">How did that session feel?</h1>
        <p class="help">${escapeHtml(planById(a.session.planId).name)} · ${fmtDuration(totalSessionSec)} timed · ${loggedSetsTotal} sets logged.</p>
      </div>

      ${
        isCondFmt
          ? `<div class="checkin-metrics">
              <div class="panel-head" style="margin-bottom:4px;">
                <span class="micro">${icon("trophy", 12)} Conditioning Benchmark · ${escapeHtml(d.benchmarkName || d.format.toUpperCase())}</span>
                ${d.targetRounds ? `<span class="spec-badge">Target ${d.targetRounds} rds</span>` : ""}
              </div>
              <div class="form-grid">
                <div class="form-field">
                  <label for="debrief-rounds">Rounds completed</label>
                  <input class="field-input" id="debrief-rounds" type="number" min="0" max="50" value="${d.roundsCompleted ?? 1}" />
                </div>
                ${
                  d.format === "amrap"
                    ? `<div class="form-field">
                        <label for="debrief-extra-reps">Extra reps beyond last round</label>
                        <input class="field-input" id="debrief-extra-reps" type="number" min="0" max="500" value="${d.extraReps ?? 0}" />
                      </div>`
                    : `<div class="form-field">
                        <label for="debrief-finish-sec">Finish time (seconds)</label>
                        <input class="field-input" id="debrief-finish-sec" type="number" min="1" max="7200" value="${d.finishSeconds ?? defaultFinishSec}" />
                      </div>`
                }
              </div>
            </div>`
          : ""
      }

      <div class="checkin-metrics">
        <div class="checkin-row">
          <label class="checkin-label" for="debrief-minutes">${icon("clock", 15)} Actual Duration (minutes)</label>
          <input type="number" class="field-input" id="debrief-minutes" min="1" max="300" value="${Math.max(1, Math.round((getSessionElapsedSeconds(a) || 60) / 60))}" style="width:96px;" />
        </div>
        <div class="checkin-row">
          <span class="checkin-label">${icon("flame", 15)} Overall Session RPE (1–10)</span>
          <div class="scale-pills" role="group" aria-label="Session RPE">
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
              .map(
                (v) =>
                  `<button type="button" class="scale-pill ${d.sessionRpe === v ? "on" : ""}" aria-pressed="${d.sessionRpe === v}" data-debrief="sessionRpe" data-value="${v}" data-rpe-zone="${rpeZone(v)}">${v}</button>`,
              )
              .join("")}
          </div>
        </div>
        <div class="checkin-row">
          <span class="checkin-label">${icon("battery", 15)} Fatigue after session (1–5)</span>
          <div class="scale-pills" role="group" aria-label="Post-session fatigue">
            ${[1, 2, 3, 4, 5]
              .map(
                (v) =>
                  `<button type="button" class="scale-pill ${d.fatigue === v ? "on" : ""}" aria-pressed="${d.fatigue === v}" data-debrief="fatigue" data-value="${v}">${v}</button>`,
              )
              .join("")}
          </div>
        </div>
        <div class="checkin-row">
          <span class="checkin-label">${icon("heart", 15)} Pump & effort quality (1–5)</span>
          <div class="scale-pills" role="group" aria-label="Pump and effort">
            ${[1, 2, 3, 4, 5]
              .map(
                (v) =>
                  `<button type="button" class="scale-pill ${d.pump === v ? "on" : ""}" aria-pressed="${d.pump === v}" data-debrief="pump" data-value="${v}">${v}</button>`,
              )
              .join("")}
          </div>
        </div>
      </div>

      <div>
        <span class="rail-label">Any sore or fatigued zones?</span>
        <div class="chips">
          ${BODY_ZONES.map((z) => {
            const on = d.sorenessTags.includes(z.id);
            return `<button type="button" class="chip ${on ? "on" : ""}" aria-pressed="${on}" data-debrief-zone="${z.id}">${icon(on ? "check" : "plus", 12)}${escapeHtml(z.name)}</button>`;
          }).join("")}
        </div>
      </div>

      <div class="form-field">
        <label for="debrief-notes">Session notes (optional)</label>
        <textarea class="field-textarea" id="debrief-notes" placeholder="e.g. Right ring finger felt snappy on 20 mm edge...">${escapeHtml(d.notes)}</textarea>
      </div>

      <div id="debrief-error" class="autoreg-alert" data-status="stop_pain" role="alert" ${a.debriefError ? "" : "hidden"}>
        <div>
          <b>Could not save session</b>
          <div class="help" style="color:var(--ink-soft);margin-top:2px;">${escapeHtml(a.debriefError || "")}</div>
        </div>
      </div>

      <div class="dialog-actions">
        <button type="button" class="primary" data-action="save-debrief">${icon("checkCircle", 15)} Save & compute next adaptations</button>
      </div>
    </div>`;

  savePlayerDraft();
  playerDialog.querySelector("#player-title")?.focus({ preventScroll: true });
}

function renderSummaryScreen(result) {
  const { session, newPRs, nextSessionChanges, autoDeloadTriggered } = result;
  const debrief = result.coachDebrief || buildLocalPostSessionDebrief(result);
  playerDialog.innerHTML = `
    <div class="debrief-view">
      ${dialogHead("Session recorded", "player-finish-close")}
      <div style="display:flex;align-items:center;gap:12px;">
        <span class="block-mark tone1">${icon("check", 22)}</span>
        <div>
          <h1 id="player-title" tabindex="-1" style="margin:0;">Session complete</h1>
          <p class="help">${escapeHtml(planById(session.plan).name)} · ${fmtDuration(session.seconds)} · RPE ${session.sessionRpe ?? "--"}</p>
        </div>
      </div>

      <div class="coach-insights-card" role="status">
        <div class="coach-title-wrap">
          <span class="coach-avatar">${icon("spark", 16)}</span>
          <div>
            <span class="micro">AI Coach Takeaway${debrief.mode === "deepseek" ? ` · ${escapeHtml(debrief.model)}` : ""}</span>
            <b style="display:block;font-size:15px;">${escapeHtml(debrief.headline)}</b>
          </div>
        </div>
        <p class="help" style="color:var(--ink-soft);margin:0;">${escapeHtml(debrief.advice)}</p>
      </div>

      ${
        newPRs.length
          ? `<div class="pr-banner">
              ${newPRs
                .map(
                  (pr) =>
                    `<span class="pr-badge">${icon("trophy", 14)} NEW PR · ${escapeHtml(pr.exerciseName)}: ${escapeHtml(pr.label)}</span>`,
                )
                .join("")}
            </div>`
          : ""
      }

      ${
        autoDeloadTriggered
          ? `<div class="autoreg-alert" data-status="ease_off"><div><b>Auto-deload triggered</b><div class="help" style="color:var(--ink-soft);">Two consecutive high-fatigue sessions detected. Next session volume will trim ~35%.</div></div></div>`
          : ""
      }

      <div class="adaptation-diff">
        <div class="adaptation-head">${icon("spark", 16)}<span>What changed for your next session</span></div>
        ${
          nextSessionChanges.length
            ? nextSessionChanges
                .slice(0, 6)
                .map(
                  (ch) => `<div class="diff-row">
                    <div><b>${escapeHtml(ch.exerciseName)}</b><div class="help">${escapeHtml(ch.reason)}</div></div>
                    <span class="diff-arrow">${escapeHtml(ch.summary)}</span>
                  </div>`,
                )
                .join("")
            : `<p class="help">Targets held steady based on today's balanced effort.</p>`
        }
      </div>

      <div class="dialog-actions">
        <button type="button" class="neutral" data-action="player-finish-today">Back to Cockpit</button>
        <button type="button" class="primary" data-action="player-finish-progress">Open Progress Studio ${icon("arrow", 14)}</button>
      </div>
    </div>`;

  playerDialog.querySelector("#player-title")?.focus({ preventScroll: true });
}

function requestPlayerClose() {
  if (!activePlayer || activePlayer.mode === "summary") {
    stopPlayer();
    playerDialog.close();
    render();
    return;
  }
  if (activePlayer.confirmExit) return;
  clearPlayer3D();
  activePlayer.confirmExit = true;
  activePlayer.wasPaused = activePlayer.paused;
  freezeSessionClock(activePlayer);
  pausePlayer();
  playerDialog.innerHTML = `<div class="debrief-view">
    <span class="kicker">Session paused</span>
    <h1 id="player-title">Leave this session?</h1>
    <p class="cue">Unfinished sessions aren't recorded to your training log.</p>
    <div class="dialog-actions">
      <button type="button" class="neutral" data-action="player-leave">Leave session</button>
      <button type="button" class="primary" data-action="player-continue">Keep training</button>
    </div>
  </div>`;
  playerDialog.querySelector('[data-action="player-continue"]')?.focus();
}

function needsBoardSkip(ex, accumulatedSec) {
  if (!ex || ex.idx !== 1 || !ex.gear?.startsWith("Beastmaker")) return false;
  if (ex.id === "bm-ramp-hang" || ex.id === "board-hang") return accumulatedSec < 300;
  return accumulatedSec < 510;
}

function advancePlayerStation(delta) {
  const a = activePlayer;
  if (!a) return;
  if (delta < 0 && a.i > 0) {
    a.i -= 1;
    delete a.editingSetIdx;
    a.skippedBoard = false;
    initPrepPhase();
    renderPlayerScreen();
    playerDialog.scrollTop = 0;
    return;
  }
  if (delta > 0) {
    if (a.mode === "reps" && a.repPhaseStartedAt) {
      a.accumulated += Math.max(0, Math.min(300, (performance.now() - a.repPhaseStartedAt) / 1000));
      a.repPhaseStartedAt = null;
    } else if (a.mode !== "prep" && a.mode !== "ready" && a.mode !== "done") {
      a.accumulated += Math.min(currentTimerElapsed(), a.timerTotal);
    }
    a.i += 1;
    delete a.editingSetIdx;
    a.skippedBoard = false;
    if (a.i < a.exercises.length) {
      initPrepPhase();
      savePlayerDraft();
      renderPlayerScreen();
      playerDialog.scrollTop = 0;
    } else {
      renderDebriefScreen();
    }
  }
}

playerDialog.addEventListener("cancel", (e) => {
  if (e.target && e.target !== playerDialog) return;
  if (activePlayer && activePlayer.mode !== "summary") {
    e.preventDefault();
    requestPlayerClose();
  }
});

playerDialog.addEventListener("close", (e) => {
  if (e?.target && e.target !== playerDialog) return;
  if (activePlayer && activePlayer.mode === "summary") {
    stopPlayer();
    render();
  }
});

function syncLiveSetFieldInPlace(si, field, val) {
  if (!activePlayer) return;
  const ex = activePlayer.exercises[activePlayer.i];
  const sets = activePlayer.setsByIdx[activePlayer.i] || [];
  const st = sets[si];
  if (!ex || !st) return;
  const isHold = ex.targetHoldSec != null && ex.targetReps == null;
  const isPinch = isPinchExercise(ex);
  const usesLoad =
    ex.targetLoadKg != null ||
    ex.recommendedLoadKg != null ||
    Boolean(ex.loadEquipment) ||
    ex.gear?.startsWith("Beastmaker") ||
    isPinch;

  // Update matching dial ticks & readout without interrupting native scroll momentum
  const vp = playerDialog.querySelector(`.dial-viewport[data-dial-viewport="${si}:${field}"]`);
  if (vp) {
    vp.setAttribute("aria-valuenow", String(val));
    if (field === "rpe") vp.setAttribute("aria-valuetext", `RPE ${val} out of 10`);
    for (const tick of vp.querySelectorAll(".dial-tick")) {
      const parts = (tick.dataset.dialPick || "").split(":");
      const tv = Number(parts[2]);
      toggleClassSafe(tick, "is-selected", Math.abs(tv - val) < 0.01);
    }
  }

  if (field === "rpe") {
    const zone = st.quality === "pain" ? "max" : rpeZone(val);
    const rpeReadout = playerDialog.querySelector(`[data-rpe-readout="${si}"]`);
    if (rpeReadout) {
      rpeReadout.textContent = `RPE ${val}`;
      rpeReadout.dataset.rpeZone = zone;
    }
    const dialWrap = playerDialog.querySelector('.telemetry-dial[data-dial-channel="rpe"]');
    if (dialWrap) {
      dialWrap.dataset.rpeZone = zone;
      const bezel = $(".dial-bezel", dialWrap);
      if (bezel) bezel.dataset.rpeZone = zone;
      const rWrap = $(".dial-readout", dialWrap);
      if (rWrap) rWrap.dataset.rpeZone = zone;
    }
    const zoneBadge = $(".telemetry-console .rpe-zone-badge", playerDialog);
    if (zoneBadge) {
      zoneBadge.dataset.rpeZone = zone;
      zoneBadge.textContent = st.quality === "pain" ? "Joint pain flagged" : rpeEffortCopy(val);
    }
  } else {
    const numInp = playerDialog.querySelector(`input[data-input="${si}:${field}"]`);
    if (numInp && document.activeElement !== numInp) {
      numInp.value = String(val);
    }
  }

  // Sync corresponding .set-row summary badges
  const row = playerDialog.querySelector(`.set-row[data-set-idx="${si}"]`);
  if (row) {
    const metricEl = $(".set-metric-val", row);
    if (metricEl) {
      metricEl.textContent = `${isHold ? `${st.holdSec ?? 0}s` : `${st.reps ?? 0} reps`}${ex.bothSides && !isHold ? "/side" : ""}`;
    }
    const rpeChip = $(".set-rpe-chip", row);
    if (rpeChip) {
      rpeChip.dataset.rpeZone = st.quality === "pain" ? "max" : rpeZone(st.rpe);
      rpeChip.textContent = st.quality === "pain" ? "PAIN !" : `RPE ${st.rpe ?? 7.5}`;
    }
    if (usesLoad) {
      const pillsWrap = $(".set-summary-pills", row);
      let loadChip = $(".set-load-chip", row);
      if (st.loadKg != null && st.loadKg !== 0) {
        const loadTxt = `${isPinch ? st.loadKg : (st.loadKg > 0 ? `+${st.loadKg}` : st.loadKg)} kg`;
        if (loadChip) {
          loadChip.textContent = loadTxt;
        } else if (pillsWrap && rpeChip) {
          loadChip = document.createElement("span");
          loadChip.className = "set-load-chip tabular";
          loadChip.textContent = loadTxt;
          rpeChip.before(loadChip);
        }
      } else if (loadChip) {
        loadChip.remove?.();
      }
    }
  }

  if (activePlayer.mode === "reps") {
    const { activeSetIdx } = getActiveSetInfo(activePlayer, ex);
    if (si === activeSetIdx) updateStageBottomUI();
  }
  if (st.logged) {
    const loggedSets = sets.filter((s) => s.logged);
    activePlayer.autoreg[activePlayer.i] = loggedSets.length
      ? evaluateSetAutoregulation(ex, loggedSets)
      : null;
    savePlayerDraft();
  }
}

playerDialog.addEventListener("input", (ev) => {
  if (!activePlayer) return;
  const input = ev.target;
  if (input.id === "debrief-notes") {
    activePlayer.debrief.notes = input.value;
    return;
  }
  if (input.id === "debrief-rounds") {
    const raw = String(input.value ?? "").trim();
    const n = raw === "" ? NaN : Number(raw);
    activePlayer.debrief.roundsCompleted = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
    return;
  }
  if (input.id === "debrief-extra-reps") {
    const raw = String(input.value ?? "").trim();
    const n = raw === "" ? NaN : Number(raw);
    activePlayer.debrief.extraReps = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
    return;
  }
  if (input.id === "debrief-finish-sec") {
    const raw = String(input.value ?? "").trim();
    const n = raw === "" ? NaN : Number(raw);
    activePlayer.debrief.finishSeconds = Number.isFinite(n) ? Math.max(1, Math.round(n)) : 60;
    return;
  }
  if (input.dataset.input) {
    const [siRaw, field] = input.dataset.input.split(":");
    const si = Number(siRaw);
    const ex = activePlayer.exercises[activePlayer.i];
    const st = activePlayer.setsByIdx[activePlayer.i]?.[si];
    if (st && (field === "reps" || field === "holdSec" || field === "loadKg")) {
      const raw = String(input.value ?? "").trim();
      const n = raw === "" ? NaN : Number(raw);
      if (!Number.isFinite(n)) {
        if (field === "loadKg") st[field] = null;
        return;
      }
      st[field] =
        field === "loadKg"
          ? isPinchExercise(ex)
            ? Math.max(0, Math.round(n * 2) / 2)
            : Math.round(n * 2) / 2
          : Math.max(0, Math.round(n));
      syncLiveSetFieldInPlace(si, field, st[field]);
      const vp = playerDialog.querySelector(`.dial-viewport[data-dial-viewport="${si}:${field}"]`);
      if (vp) syncDialScrollPositions(vp.parentNode, true);
    }
  }
});

// Touch / trackpad scroll-snap tracking & desktop mouse drag-scrubbing for Telemetry Drum Dials
playerDialog.addEventListener?.(
  "scroll",
  (ev) => {
    const vp = ev.target;
    if (!activePlayer || !vp?.dataset?.dialViewport) return;
    if (vp._progScrollUntil && Date.now() < vp._progScrollUntil) return;
    if (!(vp.clientWidth > 0)) return;
    const [siRaw, field] = vp.dataset.dialViewport.split(":");
    const si = Number(siRaw);
    const st = activePlayer.setsByIdx[activePlayer.i]?.[si];
    if (!st) return;
    const center = vp.scrollLeft + vp.clientWidth / 2;
    let bestTick = null;
    let bestDist = Infinity;
    for (const tick of vp.querySelectorAll(".dial-tick")) {
      const tc = tick.offsetLeft + tick.offsetWidth / 2;
      const dist = Math.abs(tc - center);
      if (dist < bestDist) {
        bestDist = dist;
        bestTick = tick;
      }
    }
    if (!bestTick?.dataset?.dialPick) return;
    const nextVal = Number(bestTick.dataset.dialPick.split(":")[2]);
    if (!Number.isFinite(nextVal) || Math.abs((Number(st[field]) || 0) - nextVal) < 0.01) return;
    st[field] = nextVal;
    if (field === "rpe" && st.quality !== "pain") {
      st.quality = nextVal >= 9 ? "grind" : "clean";
    }
    syncLiveSetFieldInPlace(si, field, nextVal);
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(4);
      } catch {
        // Ignore blocked haptics
      }
    }
  },
  true,
);

let dialPointerDrag = null;
playerDialog.addEventListener("pointerdown", (ev) => {
  if (ev.pointerType !== "mouse" || ev.button !== 0) return;
  const vp = ev.target?.closest?.(".dial-viewport");
  if (!vp) return;
  dialPointerDrag = {
    vp,
    pointerId: ev.pointerId,
    startX: ev.clientX,
    startScroll: vp.scrollLeft || 0,
    moved: false,
  };
});
playerDialog.addEventListener("pointermove", (ev) => {
  if (!dialPointerDrag || dialPointerDrag.pointerId !== ev.pointerId) return;
  const dx = ev.clientX - dialPointerDrag.startX;
  if (Math.abs(dx) > 4) dialPointerDrag.moved = true;
  if (dialPointerDrag.moved) {
    dialPointerDrag.vp.scrollLeft = Math.max(0, dialPointerDrag.startScroll - dx);
  }
});
for (const pEvt of ["pointerup", "pointercancel"]) {
  playerDialog.addEventListener(pEvt, (ev) => {
    if (!dialPointerDrag || dialPointerDrag.pointerId !== ev.pointerId) return;
    const wasMoved = dialPointerDrag.moved;
    const vp = dialPointerDrag.vp;
    dialPointerDrag = null;
    if (wasMoved) {
      vp._suppressNextClickUntil = Date.now() + 120;
      syncDialScrollPositions(vp.parentNode, true);
    }
  });
}

playerDialog.addEventListener("keydown", (ev) => {
  const vp = ev.target?.closest?.(".dial-viewport");
  if (!vp || !activePlayer) return;
  if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight" && ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
  ev.preventDefault();
  ev.stopPropagation?.();
  const [siRaw, field] = (vp.dataset.dialViewport || "").split(":");
  const si = Number(siRaw);
  const st = activePlayer.setsByIdx[activePlayer.i]?.[si];
  if (!st) return;
  const dir = ev.key === "ArrowRight" || ev.key === "ArrowUp" ? 1 : -1;
  if (field === "rpe") {
    st.rpe = Math.max(1, Math.min(10, Math.round(((Number(st.rpe) || 7.5) + dir * 0.5) * 2) / 2));
    if (st.quality !== "pain") st.quality = st.rpe >= 9 ? "grind" : "clean";
  } else if (field === "loadKg") {
    st.loadKg = Math.round(((Number(st.loadKg) || 0) + dir * 0.5) * 2) / 2;
  } else {
    st[field] = Math.max(0, Math.round((Number(st[field]) || 0) + dir));
  }
  refreshActionControlsUI({ smoothDial: true });
  playerDialog.querySelector(`.dial-viewport[data-dial-viewport="${si}:${field}"]`)?.focus({ preventScroll: true });
});

function checkpointPlayerExerciseLog(a, ex, loggedSets) {
  if (!a || !ex || !Array.isArray(loggedSets) || loggedSets.length === 0) return;
  const sid = a.sessionId || String(a.startedAt || Date.now());
  a.sessionId = sid;
  const res = recordExerciseLog(state, {
    exerciseId: ex.id,
    name: ex.name,
    planId: a.session?.planId || sessionPlanId,
    blockIdx: ex.idx ?? 1,
    loadEquipment: ex.loadEquipment || null,
    availableLoadsKg: Array.isArray(ex.availableLoadsKg) ? ex.availableLoadsKg : null,
    targetRpe: ex.targetRpe ?? 7,
    sets: loggedSets.map(({ reps, holdSec, loadKg, rpe, quality }) => ({
      reps,
      holdSec,
      loadKg,
      rpe,
      quality,
    })),
    sessionId: sid,
    date: Date.now(),
  });
  state = res.state;
  writeStorage("adaptive.v2", state);
}

playerDialog.addEventListener("click", async (ev) => {
  const btn = ev.target.closest("button");
  if (!btn || !activePlayer) return;
  const a = activePlayer;
  const action = btn.dataset.action;

  if (btn.dataset.playerDifficultyDelta) {
    const delta = Number(btn.dataset.playerDifficultyDelta);
    setDifficultyScalePct(sessionDifficultyScalePct + delta);
    const nextSession = getAdaptiveSession();
    const nextFlat = flattenStations(nextSession);
    a.exercises.forEach((ex, idx) => {
      const sets = a.setsByIdx[idx] || [];
      const hasAnyLogged = sets.some((s) => s.logged);
      const match =
        (nextFlat[idx]?.id === ex.id ? nextFlat[idx] : null) ||
        nextFlat.find((st) => st.id === ex.id && (ex.round == null || st.round === ex.round));
      if (!match) return;
      const allLogged = sets.length > 0 && sets.every((s) => s.logged);
      if (allLogged) return;
      Object.assign(ex, {
        targetSets: match.targetSets,
        targetReps: match.targetReps,
        targetHoldSec: match.targetHoldSec,
        targetLoadKg: match.targetLoadKg,
        recommendedLoadKg: match.recommendedLoadKg,
        targetRpe: match.targetRpe,
        dose: match.dose,
        loadDisplay: match.loadDisplay,
        loadRecipe: match.loadRecipe,
        difficulty: match.difficulty,
        tier: match.tier,
      });
      const templateSets = createInitialSetsForExercise(ex);
      const keptLogged = sets.filter((s) => s.logged);
      const neededUnlogged = hasAnyLogged
        ? Math.max(0, templateSets.length - keptLogged.length)
        : templateSets.length;
      const freshUnlogged = templateSets.slice(0, neededUnlogged).map((s) => ({ ...s, logged: false }));
      a.setsByIdx[idx] = [...keptLogged, ...freshUnlogged];
    });
    a.session = nextSession;
    persistState();
    savePlayerDraft();
    renderPlayerScreen();
    return;
  }

  if (action === "player-close") {
    requestPlayerClose();
  } else if (action === "player-leave") {
    clearPlayerDraft();
    stopPlayer();
    playerDialog.close();
    render();
  } else if (action === "player-continue") {
    delete a.confirmExit;
    resumeSessionClock(a);
    if (!a.wasPaused) resumePlayer();
    if (a.mode === "debrief") renderDebriefScreen();
    else renderPlayerScreen();
  } else if (action === "player-pause") {
    if (a.mode === "reps" || a.mode === "done" || a.mode === "debrief" || a.mode === "summary") return;
    a.paused ? resumePlayer() : pausePlayer();
    updatePauseBtnUI();
    updateTimerUI();
  } else if (action === "skip-prep") {
    playChime("go");
    startWorkPhase();
  } else if (action === "start-station") {
    startPrepPhase();
  } else if (action === "start-rest") {
    startRestTimer(a.exercises[a.i]?.restSec || 60);
  } else if (action === "rest-plus") {
    a.timerTotal += 15;
    updateTimerUI();
  } else if (action === "rest-skip") {
    if (a.mode === "rest") {
      a.accumulated += Math.min(currentTimerElapsed(), a.timerTotal);
    }
    if (a.restAdvanceAfter) {
      playChime("go");
      activateNextStationReady();
    } else {
      resumeWorkFromRest(false);
      updateTimerUI();
      updateTimerControlsUI();
      updatePauseBtnUI();
    }
  } else if (action === "interval-skip") {
    advanceIntervalStep();
  } else if (action === "interval-reset") {
    startPrepPhase();
  } else if (action === "toggle-sound") {
    soundEnabled = !soundEnabled;
    writeStorage("sound", soundEnabled);
    renderPlayerScreen();
  } else if (action === "toggle-wakelock") {
    if (keepAwakeEnabled && wakeLockState === "active") {
      keepAwakeEnabled = false;
      writeStorage("keepAwake", false);
      releaseScreenWakeLock();
      notice("Screen sleep allowed.");
    } else {
      keepAwakeEnabled = true;
      writeStorage("keepAwake", true);
      requestScreenWakeLock().then((ok) => {
        if (!ok && wakeLockState === "unsupported") {
          notice("Screen wake lock requires HTTPS or localhost in this browser.");
        } else if (!ok && wakeLockState === "denied") {
          notice("Screen wake lock was blocked by browser or battery saver settings.");
        }
      });
    }
  } else if (action === "toggle-player-coach") {
    playerCoachOpen = !playerCoachOpen;
    if (!playerCoachOpen) playerCoachReply = "";
    const slot = $("#player-coach-slot", playerDialog);
    if (slot) {
      slot.innerHTML = playerCoachOpen
        ? `<div class="player-coach-wrap">
            <div class="player-coach-sheet" role="region" aria-label="In-session AI Coach">
              <div class="coach-quick-chips">
                <button type="button" class="coach-chip-btn" data-player-coach-prompt="This hurts a joint, swap to a safer exercise">Pain — safe swap</button>
                <button type="button" class="coach-chip-btn" data-player-coach-prompt="This feels too hard, scale it down">Too hard</button>
                <button type="button" class="coach-chip-btn" data-player-coach-prompt="This feels too easy, make it harder">Too easy</button>
                <button type="button" class="coach-chip-btn" data-player-coach-prompt="Give me a quick form cue for this exercise">Form cue</button>
              </div>
              <div class="coach-composer">
                <input type="text" id="player-coach-input" placeholder="Ask Coach mid-workout..." />
                <button type="button" class="primary" data-action="send-player-coach">${icon("send", 13)} Ask</button>
              </div>
              ${playerCoachReply ? `<div class="player-coach-reply" role="status">${escapeHtml(playerCoachReply)}</div>` : ""}
            </div>
          </div>`
        : "";
    }
    if (playerCoachOpen) btn.classList.add("on");
    else btn.classList.remove("on");
    btn.setAttribute("aria-expanded", String(playerCoachOpen));
  } else if (action === "send-player-coach" || btn.dataset.playerCoachPrompt) {
    const prompt = btn.dataset.playerCoachPrompt || $("#player-coach-input", playerDialog)?.value?.trim();
    if (!prompt || playerCoachBusy) return;
    playerCoachBusy = true;
    const replyEl = $(".player-coach-reply", playerDialog);
    if (replyEl) replyEl.textContent = "Coach is checking...";
    const curEx = a.exercises[a.i];
    const curBlockIdx = curEx?.idx ?? 1;
    const curBlockList = a.session?.blocks?.[curBlockIdx]?.exercises || [];
    const localPos = a.exercises.slice(0, a.i).filter((st) => st.idx === curBlockIdx).length;
    const foundInBlockIdx =
      curBlockList[localPos]?.id === curEx?.id &&
      (curEx?.round == null || curBlockList[localPos]?.round === curEx.round) &&
      (curEx?.superset == null || curBlockList[localPos]?.superset === curEx.superset)
        ? localPos
        : curBlockList.findIndex(
            (item) =>
              item.id === curEx?.id &&
              (curEx?.round == null || item.round === curEx.round) &&
              (curEx?.superset == null || item.superset === curEx.superset),
          );
    const inBlockIdx = foundInBlockIdx >= 0 ? foundInBlockIdx : -1;
    const coachStationIdx =
      (a.session?.blocks || [])
        .slice(0, curBlockIdx)
        .reduce((sum, b) => sum + (b.exercises?.length || 0), 0) + Math.max(0, inBlockIdx);
    runCoachTurn({
      userMessage: prompt,
      surface: "player",
      history: [],
      settings: coachSettings,
      runtimeCtx: {
        state,
        checkIn,
        sessionConfig: {
          planId: sessionPlanId,
          climbFocus: sessionClimbFocus,
          minutes: sessionMinutes,
          variantId: sessionVariant,
          effortId: sessionEffort,
          difficultyScalePct: sessionDifficultyScalePct,
          fingerWorkoutId: sessionFingerWorkout,
          climbingGrade: state.profile.climbingGrade,
        },
        gearMode: sessionGearMode,
        equipmentIds: sessionEquipment,
        stationOverrides: coachStationOverrides,
        addedExercises: coachAddedExercises,
        activeStationIndex: coachStationIdx,
        currentSession: a.session,
        readinessScore: a.session?.readiness?.score ?? 80,
        crossAppContext: syncBridge?.getCachedCrossApp?.() || null,
      },
    })
      .then((res) => {
        void applyPeerNoteActions(res.peerNoteActions);
        playerCoachBusy = false;
        playerCoachReply = res.reply;
        if (res.sessionConfigChanged && res.sessionConfig) {
          sessionPlanId = res.sessionConfig.planId === "fingers" ? "climb" : (res.sessionConfig.planId || sessionPlanId);
          if (res.sessionConfig.planId === "fingers" || res.sessionConfig.climbFocus === "fingers") {
            sessionClimbFocus = "fingers";
          } else if (res.sessionConfig.climbFocus === "full") {
            sessionClimbFocus = "full";
          }
          sessionMinutes = res.sessionConfig.minutes || sessionMinutes;
          sessionVariant = res.sessionConfig.variantId || sessionVariant;
          if (res.sessionConfig.difficultyScalePct != null && Number.isFinite(Number(res.sessionConfig.difficultyScalePct))) {
            setDifficultyScalePct(res.sessionConfig.difficultyScalePct);
          } else if (res.sessionConfig.effortId) {
            setEffortAndSyncScale(res.sessionConfig.effortId);
          }
          sessionFingerWorkout = res.sessionConfig.fingerWorkoutId || sessionFingerWorkout;
          if (res.sessionConfig.climbingGrade && res.sessionConfig.climbingGrade !== state.profile.climbingGrade) {
            state = { ...state, profile: { ...state.profile, climbingGrade: res.sessionConfig.climbingGrade } };
          }
          if (res.gearMode) sessionGearMode = res.gearMode;
          if (Array.isArray(res.equipmentIds)) {
            sessionEquipment = res.equipmentIds;
            const firstBoard = res.equipmentIds.find((id) => id === "bm1000" || id === "bm2000");
            activeBoardView = firstBoard === "bm2000" ? "2000" : firstBoard === "bm1000" ? "1000" : null;
          }
          customizeDirty = false;
        } else if (res.difficultyScalePct != null && Number.isFinite(Number(res.difficultyScalePct))) {
          setDifficultyScalePct(res.difficultyScalePct);
        }
        if (res.checkinChanged && res.checkIn) {
          checkIn = res.checkIn;
          writeStorage("checkin", checkIn);
        }
        if (res.profileChanged && res.profile) {
          state = { ...state, profile: res.profile };
          if (Number.isFinite(Number(res.profile.difficultyScalePct))) {
            setDifficultyScalePct(res.profile.difficultyScalePct);
          }
        }
        if (res.mesocycleChanged && res.mesocycle) {
          const usedAdjustMicrocycle = Boolean(res.trace?.toolCalls?.some((t) => t.name === "adjust_planned_microcycle"));
          let allowMeso = true;
          if (usedAdjustMicrocycle && hasActiveCoachSchedule(state)) {
            allowMeso = typeof window.confirm === "function"
              ? window.confirm("An active MCP Coach Plan schedule exists. Apply this local AI coach microcycle adjustment?")
              : true;
          }
          if (allowMeso) {
            state = {
              ...state,
              mesocycle: res.mesocycle,
              ...(usedAdjustMicrocycle && state.orchestratedSchedule && Object.keys(state.orchestratedSchedule).length > 0
                ? { orchestratedSchedule: stampLocalAthleteScheduleEntries(state) }
                : {}),
            };
            selectedWeek = res.mesocycle.currentWeek || selectedWeek;
          }
        }
        if (res.stationOverrides) coachStationOverrides = res.stationOverrides;
        const rebuiltSession = Boolean(res.trace?.toolCalls?.some((t) => t.name === "build_tailored_session"));
        if (
          res.sessionConfigChanged &&
          (rebuiltSession || !(Array.isArray(res.addedExercises) && res.addedExercises.length > 0))
        ) {
          coachAddedExercises = [];
        }
        if (Array.isArray(res.addedExercises) && res.addedExercises.length > 0) {
          for (const added of res.addedExercises) {
            const idx = coachAddedExercises.findIndex(
              (item) => item?.blockIdx === added?.blockIdx && item?.exercise?.id === added?.exercise?.id,
            );
            if (idx >= 0) {
              coachAddedExercises = coachAddedExercises.map((item, k) => (k === idx ? added : item));
            } else {
              coachAddedExercises = [...coachAddedExercises, added];
            }
          }
        }
        if (res.sessionConfigChanged || res.profileChanged) {
          persistState();
        }
        const liveCurEx = a.exercises[a.i];
        const updatedEx =
          inBlockIdx >= 0 ? res.session?.blocks?.[curBlockIdx]?.exercises?.[inBlockIdx] || null : null;
        if (updatedEx && liveCurEx && updatedEx.id === liveCurEx.id) {
          const addedMatchIdx = coachAddedExercises.findIndex(
            (item) => item?.blockIdx === curBlockIdx && item?.exercise?.id === liveCurEx.id,
          );
          if (addedMatchIdx >= 0) {
            coachAddedExercises = coachAddedExercises.map((item, idx) =>
              idx === addedMatchIdx ? { ...item, exercise: { ...updatedEx } } : item,
            );
          }
        }
        const toolCalls = Array.isArray(res.trace?.toolCalls) ? res.trace.toolCalls : [];
        const isDoseOnlyAdjustment =
          !res.sessionConfigChanged &&
          toolCalls.length > 0 &&
          toolCalls.every((t) => t.name === "adjust_station_dose" || t.name === "get_athlete_context");
        const hasExplicitSwap = toolCalls.some((t) => t.name === "swap_station_exercise");
        let currentStationSwapped = false;
        if (
          !isDoseOnlyAdjustment &&
          (!res.sessionConfigChanged || hasExplicitSwap) &&
          updatedEx &&
          liveCurEx &&
          updatedEx.id !== liveCurEx.id
        ) {
          applyLivePlayerSwap(
            liveCurEx.originalId || liveCurEx.id,
            updatedEx.id,
            rebuiltSession ? undefined : { overrideEx: updatedEx, blockIdx: curBlockIdx, inBlockIdx },
          );
          currentStationSwapped = true;
        }
        let staleReplacedCurrent = false;
        if (res.sessionConfigChanged) {
          const activeGearSet = new Set(getEffectiveSessionGear());
          const isStaleGearStation = (st) => {
            if (!st) return false;
            if (!isExerciseCompatibleWithGear(st, activeGearSet)) return true;
            if (isFingerHangExercise(st.id)) {
              const g = String(st.gear || "");
              if (g.includes("1000") && !activeGearSet.has("bm1000")) return true;
              if (g.includes("2000") && !activeGearSet.has("bm2000")) return true;
            }
            return false;
          };
          const staleIndices = [];
          for (let idx = a.i; idx < a.exercises.length; idx++) {
            const st = a.exercises[idx];
            const hasLogged = (a.setsByIdx[idx] || []).some((s) => s?.logged);
            if ((idx === a.i || !hasLogged) && isStaleGearStation(st)) {
              staleIndices.push(idx);
            }
          }
          const adapted = getAdaptiveSession();
          if (adapted) {
            a.session = {
              ...adapted,
              blocks: a.session?.blocks || adapted.blocks,
            };
          }
          if (staleIndices.length > 0) {
            const staleIndexSet = new Set(staleIndices);
            const soreZones = Object.entries(checkIn?.soreness || {})
              .filter(([, lvl]) => Number(lvl) >= 2)
              .map(([z]) => z);
            const tendonBlocked = Boolean(
              adapted?.readiness?.tendonGuardrail?.blocked || (checkIn?.soreness?.fingers || 0) >= 2,
            );
            const addedExerciseIds = new Set(
              (Array.isArray(res.addedExercises) ? res.addedExercises : [])
                .map((x) => x?.exercise?.id)
                .filter(Boolean),
            );
            const usedIds = new Set([
              ...a.exercises.filter((_, i) => !staleIndexSet.has(i)).map((x) => x.id),
              ...addedExerciseIds,
            ]);
            const replacementByGroup = new Map();
            const boardName =
              activeGearSet.has("bm2000") && !activeGearSet.has("bm1000") ? "Beastmaker 2000" : "Beastmaker 1000";
            for (const idx of staleIndices) {
              const st = a.exercises[idx];
              const baseOrigId = st.originalId || st.id;
              const groupKey = `${st.idx}:${baseOrigId}`;
              const blkExercises = adapted?.blocks?.[st.idx]?.exercises || [];
              let template = replacementByGroup.get(groupKey) || null;
              let nextSt = null;
              if (template) {
                nextSt =
                  blkExercises.find(
                    (item) =>
                      item.id === template.id &&
                      (st.round == null || item.round === st.round) &&
                      (st.superset == null || item.superset === st.superset) &&
                      !isStaleGearStation(item),
                  ) || template;
              } else {
                nextSt =
                  blkExercises.find(
                    (item) =>
                      !addedExerciseIds.has(item.id) &&
                      (item.originalId || item.id) === baseOrigId &&
                      (st.round == null || item.round === st.round) &&
                      (st.superset == null || item.superset === st.superset) &&
                      !isStaleGearStation(item),
                  ) ||
                  blkExercises.find(
                    (item) =>
                      !addedExerciseIds.has(item.id) &&
                      (item.originalId || item.id) === baseOrigId &&
                      !isStaleGearStation(item),
                  ) ||
                  null;
                if (!nextSt) {
                  nextSt =
                    blkExercises.find(
                      (item) =>
                        !usedIds.has(item.id) &&
                        !isStaleGearStation(item) &&
                        (!st.pattern || (item.pattern || EXERCISE_PROFILES[item.id]?.pattern) === st.pattern),
                    ) ||
                    blkExercises.find((item) => !usedIds.has(item.id) && !isStaleGearStation(item)) ||
                    null;
                }
                if (!nextSt) {
                  const safeId = findSafeReplacement({
                    exerciseId: st.id,
                    soreZones,
                    activeGearSet,
                    tendonBlocked,
                    excludeIds: usedIds,
                    preferredPattern: st.pattern,
                  });
                  const meta = safeId ? getExerciseById(safeId) : null;
                  if (meta) {
                    const activeGear = getEffectiveSessionGear();
                    let nextSafe = applySwappedExerciseMeta(
                      st,
                      meta,
                      boardName,
                      state.profile.climbingGrade || "7a",
                      state.profile.benchmarks?.bodyweightKg || 70,
                      {
                        effortId: sessionEffort || "standard",
                        inventory: state.profile.inventory,
                        activeEquipment: activeGear,
                        allowVest: st.idx === 1 && ["climb", "run", "cali"].includes(sessionPlanId),
                      },
                    );
                    const parsedSafe = parseSetsAndTargetsFromDose(nextSafe);
                    nextSt = {
                      ...nextSafe,
                      originalId: baseOrigId,
                      swapped: true,
                      targetSets: parsedSafe.targetSets ?? st.targetSets,
                      targetReps: parsedSafe.targetReps !== undefined ? parsedSafe.targetReps : null,
                      targetHoldSec: parsedSafe.targetHoldSec !== undefined ? parsedSafe.targetHoldSec : null,
                      restSec: parsedSafe.restSec ?? st.restSec,
                      pattern: parsedSafe.profile?.pattern || EXERCISE_PROFILES[meta.id]?.pattern || st.pattern,
                      ...(nextSafe.recommendedLoadKg != null ? { targetLoadKg: nextSafe.recommendedLoadKg } : {}),
                      alternatives: buildAlternatives(meta.id, activeGear, tendonBlocked),
                    };
                    delete nextSt.coachSwappedFrom;
                  }
                }
                if (nextSt) {
                  replacementByGroup.set(groupKey, nextSt);
                  usedIds.add(nextSt.id);
                }
              }
              if (nextSt) {
                const updatedStation = {
                  ...nextSt,
                  block: st.block,
                  idx: st.idx,
                  originalId: baseOrigId,
                  swapped: nextSt.id !== baseOrigId,
                };
                if (st.round != null) updatedStation.round = st.round;
                else delete updatedStation.round;
                if (st.rounds != null) updatedStation.rounds = st.rounds;
                else delete updatedStation.rounds;
                if (st.superset != null) updatedStation.superset = st.superset;
                else delete updatedStation.superset;
                a.exercises[idx] = updatedStation;
                const existingSets = a.setsByIdx[idx] || [];
                const loggedSets = existingSets.filter((s) => s.logged);
                const freshSets = createInitialSetsForExercise(updatedStation);
                a.setsByIdx[idx] = loggedSets.length
                  ? [...loggedSets, ...freshSets.slice(loggedSets.length)]
                  : freshSets;
                a.autoreg[idx] = loggedSets.length
                  ? evaluateSetAutoregulation(updatedStation, loggedSets)
                  : null;
              }
            }
          }
          let currentRecipeChanged = false;
          const staleIndexSet = new Set(staleIndices);
          for (let idx = a.i; idx < a.exercises.length; idx++) {
            const st = a.exercises[idx];
            if (!st || staleIndexSet.has(idx) || !isFingerHangExercise(st.id)) continue;
            const hasLogged = (a.setsByIdx[idx] || []).some((s) => s?.logged);
            if (idx !== a.i && hasLogged) continue;
            const hangLoadKg = Number(st.targetLoadKg ?? st.recommendedLoadKg);
            const prevRecipe = st.loadRecipe || "";
            if (hangLoadKg > 0 && (activeGearSet.has("plates") || activeGearSet.has("vest"))) {
              const nextRecipe = formatPlateRecipe(hangLoadKg, state.profile?.inventory, activeGearSet);
              if (nextRecipe) st.loadRecipe = nextRecipe;
              else delete st.loadRecipe;
            } else {
              delete st.loadRecipe;
            }
            if ((st.loadRecipe || "") !== prevRecipe && idx === a.i) {
              currentRecipeChanged = true;
            }
          }
          syncActivePlayerSessionBlocks(a);
          if (staleIndices.includes(a.i)) {
            staleReplacedCurrent = true;
            initPrepPhase();
            savePlayerDraft();
            renderPlayerScreen();
          } else {
            if (currentRecipeChanged) {
              const curSt = a.exercises[a.i];
              const topInfo = $(".player-top .help", playerDialog)?.parentNode || $(".player-top div", playerDialog);
              if (topInfo && curSt) {
                const existingSpecs = $(".finger-specs", topInfo);
                const nextSpecsHtml = fingerSpecsMarkup(curSt);
                if (existingSpecs && !nextSpecsHtml) {
                  if (typeof existingSpecs.remove === "function") existingSpecs.remove();
                  else existingSpecs.parentNode?.removeChild?.(existingSpecs);
                } else if (nextSpecsHtml) {
                  const tmp = document.createElement("div");
                  tmp.innerHTML = nextSpecsHtml;
                  const nextSpecs = tmp.childNodes?.[0];
                  if (existingSpecs && nextSpecs) {
                    existingSpecs.innerHTML = nextSpecs.innerHTML;
                  } else if (nextSpecs) {
                    topInfo.append(nextSpecs);
                  }
                }
              }
            }
            savePlayerDraft();
          }
        }
        if (Array.isArray(res.addedExercises) && res.addedExercises.length > 0) {
          const activeGear =
            res.gearMode === "equipment" && Array.isArray(res.equipmentIds)
              ? res.equipmentIds
              : getEffectiveSessionGear();
          for (const added of res.addedExercises) {
            const blkIdx = Number.isInteger(added.blockIdx) ? added.blockIdx : 1;
            const parsedAdd = parseSetsAndTargetsFromDose(added.exercise);
            const enrichedAdded = {
              ...added.exercise,
              targetSets: added.exercise.targetSets ?? parsedAdd.targetSets,
              targetReps: added.exercise.targetReps !== undefined ? added.exercise.targetReps : parsedAdd.targetReps,
              targetHoldSec: added.exercise.targetHoldSec !== undefined ? added.exercise.targetHoldSec : parsedAdd.targetHoldSec,
              targetRpe: added.exercise.targetRpe ?? (blkIdx === 1 ? 7 : 6),
              pattern: added.exercise.pattern || parsedAdd.profile?.pattern || EXERCISE_PROFILES[added.exercise.id]?.pattern || "mobility",
              restSec: added.exercise.restSec ?? parsedAdd.restSec ?? 60,
            };
            const tempBlocks = [{ exercises: [] }, { exercises: [] }, { exercises: [] }];
            tempBlocks[blkIdx] = { exercises: [enrichedAdded] };
            const validatedAdd = validateAndRepairTailoring({
              session: { blocks: tempBlocks },
              state,
              sessionGear: activeGear,
              checkIn,
            });
            const repairedAdded = validatedAdd.session?.blocks?.[blkIdx]?.exercises?.[0] || enrichedAdded;
            const exObj = {
              ...repairedAdded,
              block: blockLabels[blkIdx] || blockLabels[1],
              idx: blkIdx,
            };
            if (a.exercises.some((x) => x.id === exObj.id)) continue;
            // Insert after the current station (end of target block or right after a.i) without erasing completed stations
            let insertAt = a.exercises.length;
            for (let idx = a.exercises.length - 1; idx > a.i; idx--) {
              if ((a.exercises[idx].idx ?? 1) === exObj.idx) {
                insertAt = idx + 1;
                break;
              }
            }
            if (insertAt <= a.i) insertAt = Math.min(a.exercises.length, a.i + 1);
            a.exercises.splice(insertAt, 0, exObj);
            a.setsByIdx.splice(insertAt, 0, createInitialSetsForExercise(exObj));
            a.autoreg.splice(insertAt, 0, null);
          }
          syncActivePlayerSessionBlocks(a);
          // Update station counter & progress bar in place without rebuilding #player-3d or touching timer
          const curStation = a.exercises[a.i];
          const helpSpan = $(".player-top .help", playerDialog);
          if (helpSpan) {
            const curPrev = formatPreviousBest(curStation?.previousBest);
            helpSpan.textContent = `Station ${a.i + 1} of ${a.exercises.length} · ${curStation?.gear || ""}${curPrev ? ` · Last best: ${curPrev}` : ""}`;
          }
          const progBar = $(".session-progress i", playerDialog);
          if (progBar) {
            progBar.style.width = `${Math.round(((a.i + 1) / a.exercises.length) * 100)}%`;
          }
          const isLast = a.i >= a.exercises.length - 1;
          for (const nextBtn of playerDialog.querySelectorAll('[data-action="player-next"]')) {
            nextBtn.innerHTML = renderPlayerNextInnerHTML(isLast);
            nextBtn.setAttribute("aria-label", isLast ? "Finish and debrief" : "Next station");
            nextBtn.setAttribute("title", isLast ? "Finish & debrief" : "Next station");
            toggleClassSafe(nextBtn, "icon-only-ctrl", !isLast);
          }
          savePlayerDraft();
          notice(playerCoachReply);
        }
        const postLiveCurEx = a.exercises[a.i];
        const doseToolCall = toolCalls.find((t) => t.name === "adjust_station_dose" && t.result?.ok);
        const doseResult = doseToolCall?.result || null;
        const doseBlockIdx = Number.isInteger(doseResult?.blockIdx) ? doseResult.blockIdx : curBlockIdx;
        const doseInBlockIdx = Number.isInteger(doseResult?.inBlockIdx) ? doseResult.inBlockIdx : inBlockIdx;
        const doseUpdatedEx =
          isDoseOnlyAdjustment && doseInBlockIdx >= 0
            ? res.session?.blocks?.[doseBlockIdx]?.exercises?.[doseInBlockIdx] || updatedEx
            : updatedEx;
        if (
          isDoseOnlyAdjustment &&
          !currentStationSwapped &&
          !staleReplacedCurrent &&
          postLiveCurEx &&
          doseUpdatedEx &&
          doseUpdatedEx.id !== postLiveCurEx.id &&
          isExerciseCompatibleWithGear(doseUpdatedEx, new Set(getEffectiveSessionGear()))
        ) {
          applyLivePlayerSwap(postLiveCurEx.originalId || postLiveCurEx.id, doseUpdatedEx.id, {
            overrideEx: doseUpdatedEx,
            blockIdx: doseBlockIdx,
            inBlockIdx: doseInBlockIdx,
          });
          currentStationSwapped = true;
        }
        const canSyncStationFromCoach = Boolean(doseToolCall || !res.sessionConfigChanged || rebuiltSession);
        const effectiveUpdatedEx =
          !canSyncStationFromCoach
            ? null
            : doseUpdatedEx && postLiveCurEx && doseUpdatedEx.id === postLiveCurEx.id
              ? doseUpdatedEx
              : isDoseOnlyAdjustment && postLiveCurEx && doseResult
                ? {
                    ...postLiveCurEx,
                    ...(doseResult.targetSets != null ? { targetSets: doseResult.targetSets } : {}),
                    ...(doseResult.targetRpe != null ? { targetRpe: doseResult.targetRpe } : {}),
                    ...(doseResult.targetLoadKg != null
                      ? {
                          targetLoadKg: doseResult.targetLoadKg,
                          recommendedLoadKg:
                            doseResult.recommendedLoadKg != null
                              ? doseResult.recommendedLoadKg
                              : doseResult.targetLoadKg,
                        }
                      : {}),
                    ...(doseResult.recommendedLoadPctBw != null
                      ? { recommendedLoadPctBw: doseResult.recommendedLoadPctBw }
                      : {}),
                    ...(doseResult.loadDisplay != null ? { loadDisplay: doseResult.loadDisplay } : {}),
                    ...(doseResult.loadRecipe !== undefined
                      ? { loadRecipe: doseResult.loadRecipe }
                      : doseResult.targetLoadKg != null
                        ? {
                            loadRecipe:
                              isFingerHangExercise(postLiveCurEx.id) && Number(doseResult.targetLoadKg) > 0
                                ? formatPlateRecipe(
                                    doseResult.targetLoadKg,
                                    state.profile?.inventory,
                                    new Set(getEffectiveSessionGear()),
                                  ) || undefined
                                : undefined,
                          }
                        : {}),
                    ...(doseResult.dose ? { dose: doseResult.dose } : {}),
                  }
                : null;
        if (effectiveUpdatedEx && postLiveCurEx && !currentStationSwapped && !staleReplacedCurrent) {
          const syncFields = [
            "targetSets",
            "targetReps",
            "targetHoldSec",
            "targetRpe",
            "targetLoadKg",
            "recommendedLoadKg",
            "recommendedLoadPctBw",
            "loadDisplay",
            "loadEquipment",
            "availableLoadsKg",
            "vestLoaded",
            "loadRecipe",
            "gear",
            "dose",
            "restSec",
            "intervals",
            "rationale",
          ];
          for (const key of syncFields) {
            if (effectiveUpdatedEx[key] !== undefined) postLiveCurEx[key] = effectiveUpdatedEx[key];
          }
          if (
            effectiveUpdatedEx.loadRecipe == null &&
            (effectiveUpdatedEx === doseUpdatedEx || doseResult?.targetLoadKg != null)
          ) {
            delete postLiveCurEx.loadRecipe;
          }
          const syncBlockList = a.session?.blocks?.[doseBlockIdx]?.exercises;
          if (
            effectiveUpdatedEx === doseUpdatedEx &&
            Array.isArray(syncBlockList) &&
            doseInBlockIdx >= 0 &&
            syncBlockList[doseInBlockIdx]?.id === effectiveUpdatedEx.id
          ) {
            syncBlockList[doseInBlockIdx] = effectiveUpdatedEx;
          } else {
            syncActivePlayerSessionBlocks(a);
          }
          const curSets = a.setsByIdx[a.i];
          if (Array.isArray(curSets) && effectiveUpdatedEx.targetRpe != null) {
            curSets.forEach((st) => {
              if (!st.logged) st.rpe = effectiveUpdatedEx.targetRpe;
            });
          }
          const nextLoadKg =
            effectiveUpdatedEx.targetLoadKg != null ? effectiveUpdatedEx.targetLoadKg : effectiveUpdatedEx.recommendedLoadKg;
          if (
            Array.isArray(curSets) &&
            nextLoadKg != null &&
            (effectiveUpdatedEx.targetLoadKg != null || effectiveUpdatedEx.vestLoaded)
          ) {
            curSets.forEach((st) => {
              if (!st.logged) st.loadKg = nextLoadKg;
            });
          }
          if (Array.isArray(curSets) && Number.isInteger(effectiveUpdatedEx.targetSets)) {
            const unloggedCount = curSets.filter((st) => !st.logged).length;
            const loggedCount = curSets.length - unloggedCount;
            const desiredTotal = Math.max(loggedCount, effectiveUpdatedEx.targetSets);
            while (curSets.length > desiredTotal) {
              const dropIdx = curSets.findLastIndex((st) => !st.logged);
              if (dropIdx < 0) break;
              curSets.splice(dropIdx, 1);
            }
            while (curSets.length < desiredTotal) {
              const template = curSets[curSets.length - 1] || createInitialSetsForExercise(postLiveCurEx)[0];
              curSets.push({ ...template, logged: false });
            }
          }
          if (Array.isArray(curSets)) {
            const loggedSets = curSets.filter((s) => s.logged);
            a.autoreg[a.i] = loggedSets.length ? evaluateSetAutoregulation(postLiveCurEx, loggedSets) : null;
          }
          const topInfo = $(".player-top .help", playerDialog)?.parentNode || $(".player-top div", playerDialog);
          if (topInfo) {
            const helpSpan = $(".help", topInfo);
            if (helpSpan) {
              const curPrev = formatPreviousBest(postLiveCurEx.previousBest);
              helpSpan.textContent = `Station ${a.i + 1} of ${a.exercises.length} · ${postLiveCurEx.gear || ""}${curPrev ? ` · Last best: ${curPrev}` : ""}`;
            }
            const existingSpecs = $(".finger-specs", topInfo);
            const nextSpecsHtml = fingerSpecsMarkup(postLiveCurEx);
            if (existingSpecs && !nextSpecsHtml) {
              if (typeof existingSpecs.remove === "function") existingSpecs.remove();
              else existingSpecs.parentNode?.removeChild?.(existingSpecs);
            } else if (nextSpecsHtml) {
              const tmp = document.createElement("div");
              tmp.innerHTML = nextSpecsHtml;
              const nextSpecs = tmp.childNodes?.[0];
              if (existingSpecs && nextSpecs) {
                existingSpecs.innerHTML = nextSpecs.innerHTML;
              } else if (nextSpecs) {
                topInfo.append(nextSpecs);
              }
            }
          }
          const targetLine = $(".stage-target-line", playerDialog);
          if (targetLine) {
            targetLine.innerHTML = `<b>Target:</b> ${escapeHtml(postLiveCurEx.dose || "")}${postLiveCurEx.bothSides ? " · <b>L+R</b>" : ""}`;
          }
          const cueLine = $(".stage-cue-line", playerDialog);
          if (cueLine && postLiveCurEx.cue != null) {
            cueLine.textContent = postLiveCurEx.cue;
          }
          const infoTitle = $("#stage-info-title", playerDialog);
          if (infoTitle && postLiveCurEx.name) {
            infoTitle.textContent = postLiveCurEx.name;
          }
          if (a.mode === "ready" || a.mode === "prep") {
            a.intervalQueue = buildIntervalQueue(postLiveCurEx);
            a.intervalIdx = 0;
            if (a.mode === "ready") {
              a.timerTotal = a.intervalQueue ? a.intervalQueue[0].duration : getPlannedWorkSeconds(postLiveCurEx);
            }
            updateIntervalHudUI();
          } else if (Array.isArray(a.intervalQueue) && Number.isInteger(postLiveCurEx.targetSets)) {
            const nextQueue = buildIntervalQueue(postLiveCurEx);
            if (Array.isArray(nextQueue) && nextQueue.length > 0) {
              a.intervalIdx = Math.max(0, Math.min(a.intervalIdx || 0, nextQueue.length - 1));
              a.intervalQueue = nextQueue;
              updateIntervalHudUI();
            }
          }
          if (a.mode === "reps" || a.mode === "ready" || a.mode === "done") {
            updateStageBottomUI();
          }
          const controlCol = $(".action-control-col", playerDialog);
          if (controlCol) {
            controlCol.innerHTML = renderActionControlColHTML(a, postLiveCurEx);
            syncDialScrollPositions(controlCol, false);
          }
          savePlayerDraft();
        }
        const existingReply = $(".player-coach-reply", playerDialog);
        if (existingReply) {
          existingReply.textContent = playerCoachReply;
        } else {
          const sheet = $(".player-coach-sheet", playerDialog);
          if (sheet) {
            const replyNode = document.createElement("div");
            replyNode.className = "player-coach-reply";
            replyNode.setAttribute("role", "status");
            replyNode.textContent = playerCoachReply;
            sheet.append(replyNode);
          }
        }
      })
      .catch(() => {
        playerCoachBusy = false;
      });
  } else if (action === "open-stage-info") {
    const infoDlg = $(".stage-info-dialog", playerDialog);
    if (infoDlg) {
      if (!infoDlg._lightDismissBound && typeof HTMLDialogElement !== "undefined" && !("closedBy" in HTMLDialogElement.prototype)) {
        infoDlg._lightDismissBound = true;
        let pressedOutside = false;
        const isOutside = (e) => {
          const r = infoDlg.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        infoDlg.addEventListener("pointerdown", (e) => {
          pressedOutside = e.target === infoDlg && isOutside(e);
        });
        infoDlg.addEventListener("pointerup", (e) => {
          if (pressedOutside && e.target === infoDlg && isOutside(e)) infoDlg.close();
          pressedOutside = false;
        });
      }
      if (!infoDlg.open) infoDlg.showModal();
      $(".stage-info-close", infoDlg)?.focus({ preventScroll: true });
    }
  } else if (action === "close-stage-info") {
    const infoDlg = $(".stage-info-dialog", playerDialog);
    if (infoDlg?.open) infoDlg.close();
    $(".stage-info-btn", playerDialog)?.focus({ preventScroll: true });
  } else if (action === "player-swap") {
    showSwapModal(a.exercises[a.i], true);
  } else if (action === "add-set") {
    const sets = a.setsByIdx[a.i];
    const last = sets[sets.length - 1] || createInitialSetsForExercise(a.exercises[a.i])[0];
    sets.push({ ...last, logged: false });
    a.editingSetIdx = sets.length - 1;
    refreshActionControlsUI({ smoothDial: false });
    savePlayerDraft();
  } else if (btn.dataset.selectSet !== undefined) {
    const si = Number(btn.dataset.selectSet);
    if (Number.isInteger(si) && a.setsByIdx[a.i]?.[si]) {
      a.editingSetIdx = si;
      refreshActionControlsUI({ smoothDial: false });
    }
  } else if (btn.dataset.dialPick) {
    const vp = btn.closest?.(".dial-viewport");
    if (vp?._suppressNextClickUntil && Date.now() < vp._suppressNextClickUntil) return;
    const [siRaw, field, valRaw] = btn.dataset.dialPick.split(":");
    const si = Number(siRaw);
    const val = Number(valRaw);
    const st = a.setsByIdx[a.i]?.[si];
    if (st && Number.isFinite(val)) {
      if (field === "rpe") {
        st.rpe = Math.max(1, Math.min(10, val));
        if (st.quality !== "pain") st.quality = st.rpe >= 9 ? "grind" : "clean";
      } else if (field === "loadKg") {
        st.loadKg = Math.round(val * 2) / 2;
      } else if (field === "reps" || field === "holdSec") {
        st[field] = Math.max(0, Math.round(val));
      }
      syncLiveSetFieldInPlace(si, field, st[field]);
      if (vp) syncDialScrollPositions(vp.parentNode, true);
    }
  } else if (btn.dataset.rpeStep) {
    const [siRaw, deltaRaw] = btn.dataset.rpeStep.split(":");
    const si = Number(siRaw);
    const delta = Number(deltaRaw);
    const st = a.setsByIdx[a.i]?.[si];
    if (st && Number.isFinite(delta)) {
      const cur = Number(st.rpe) || 7.5;
      st.rpe = Math.max(1, Math.min(10, Math.round((cur + delta) * 2) / 2));
      if (st.quality !== "pain") st.quality = st.rpe >= 9 ? "grind" : "clean";
      syncLiveSetFieldInPlace(si, "rpe", st.rpe);
      const vp = playerDialog.querySelector(`.dial-viewport[data-dial-viewport="${si}:rpe"]`);
      if (vp) syncDialScrollPositions(vp.parentNode, true);
    }
  } else if (btn.dataset.step) {
    const [siRaw, field, delta] = btn.dataset.step.split(":");
    const si = Number(siRaw);
    const ex = a.exercises[a.i];
    const st = a.setsByIdx[a.i]?.[si];
    if (st) {
      if (field === "loadKg" && Array.isArray(ex?.availableLoadsKg) && ex.availableLoadsKg.length > 0) {
        const loads = ex.availableLoadsKg;
        const cur = Number(st.loadKg) || 0;
        let idx = loads.findIndex((w) => Math.abs(w - cur) < 0.01);
        if (idx < 0) {
          idx = loads.reduce((bestI, w, i) => (Math.abs(w - cur) < Math.abs(loads[bestI] - cur) ? i : bestI), 0);
        }
        const nextIdx = Math.max(0, Math.min(loads.length - 1, idx + Number(delta)));
        st.loadKg = loads[nextIdx];
      } else {
        const step = field === "loadKg" ? 0.5 : 1;
        const cur = Number(st[field]) || 0;
        const next =
          field === "loadKg" && !isPinchExercise(ex)
            ? cur + Number(delta) * step
            : Math.max(0, cur + Number(delta) * step);
        st[field] = next;
      }
      const vp = playerDialog.querySelector(`.dial-viewport[data-dial-viewport="${si}:${field}"]`);
      const hasTick = vp && [...vp.querySelectorAll(".dial-tick")].some(
        (t) => Math.abs(Number((t.dataset.dialPick || "").split(":")[2]) - st[field]) < 0.01,
      );
      if (hasTick) {
        syncLiveSetFieldInPlace(si, field, st[field]);
        syncDialScrollPositions(vp.parentNode, true);
      } else {
        if (st.logged) savePlayerDraft();
        refreshActionControlsUI({ smoothDial: false });
      }
    }
  } else if (btn.dataset.setLoad) {
    const [si, kg] = btn.dataset.setLoad.split(":");
    const st = a.setsByIdx[a.i]?.[Number(si)];
    if (st) {
      st.loadKg = Number(kg);
      if (st.logged) savePlayerDraft();
      refreshActionControlsUI({ smoothDial: true });
    }
  } else if (btn.dataset.setRpe) {
    const [si, rpe] = btn.dataset.setRpe.split(":");
    const st = a.setsByIdx[a.i]?.[Number(si)];
    if (st) {
      st.rpe = Number(rpe);
      st.quality = Number(rpe) >= 9 ? "grind" : "clean";
      if (st.logged) savePlayerDraft();
      refreshActionControlsUI({ smoothDial: true });
    }
  } else if (btn.dataset.setPain !== undefined) {
    const st = a.setsByIdx[a.i]?.[Number(btn.dataset.setPain)];
    if (st) {
      st.quality = st.quality === "pain" ? "clean" : "pain";
      if (st.logged) {
        const loggedSets = a.setsByIdx[a.i].filter((s) => s.logged);
        a.autoreg[a.i] = loggedSets.length ? evaluateSetAutoregulation(a.exercises[a.i], loggedSets) : null;
        savePlayerDraft();
      }
      refreshActionControlsUI({ smoothDial: false });
    }
  } else if (btn.dataset.logSet !== undefined) {
    const si = Number(btn.dataset.logSet);
    const st = a.setsByIdx[a.i]?.[si];
    if (st) {
      st.logged = !st.logged;
      if (st.logged && a.mode === "reps" && a.repPhaseStartedAt) {
        a.accumulated += Math.max(5, Math.min(300, (performance.now() - a.repPhaseStartedAt) / 1000));
        a.repPhaseStartedAt = performance.now();
      }
      delete a.editingSetIdx;
      const ex = a.exercises[a.i];
      const loggedSets = a.setsByIdx[a.i].filter((s) => s.logged);
      a.autoreg[a.i] = loggedSets.length ? evaluateSetAutoregulation(ex, loggedSets) : null;
      if (loggedSets.length) checkpointPlayerExerciseLog(a, ex, loggedSets);
      savePlayerDraft();
      if (st.logged && a.mode !== "done" && a.autoreg[a.i]?.status !== "stop_pain") {
        const restDur = a.autoreg[a.i]?.nextSetTarget?.restSec || ex.restSec || 60;
        const allLogged = a.setsByIdx[a.i].every((s) => s.logged);
        const nextIdx = allLogged ? getNextPlayableStationIdx(a) : null;
        if (!(allLogged && nextIdx == null)) {
          startRestTimer(
            restDur,
            nextIdx != null
              ? { advanceAfter: true, nextStationName: a.exercises[nextIdx]?.name || "" }
              : {},
          );
        }
      }
      refreshActionControlsUI({ smoothDial: false });
      updateStageBottomUI();
      updateTimerUI();
      updateTimerControlsUI();
      updatePauseBtnUI();
    }
  } else if (action === "log-active-set") {
    const { sets, activeSet } = getActiveSetInfo(a, a.exercises[a.i]);
    if (activeSet) {
      if (a.mode === "reps" && a.repPhaseStartedAt) {
        a.accumulated += Math.max(5, Math.min(300, (performance.now() - a.repPhaseStartedAt) / 1000));
        a.repPhaseStartedAt = null;
      }
      activeSet.logged = true;
      delete a.editingSetIdx;
      const ex = a.exercises[a.i];
      const loggedSets = sets.filter((s) => s.logged);
      a.autoreg[a.i] = loggedSets.length ? evaluateSetAutoregulation(ex, loggedSets) : null;
      if (loggedSets.length) checkpointPlayerExerciseLog(a, ex, loggedSets);
      savePlayerDraft();
      const allLogged = sets.every((s) => s.logged);
      if (a.autoreg[a.i]?.status !== "stop_pain") {
        const restDur = a.autoreg[a.i]?.nextSetTarget?.restSec || ex.restSec || 60;
        const nextIdx = allLogged ? getNextPlayableStationIdx(a) : null;
        if (allLogged && nextIdx == null) {
          completeCurrentStation({ alreadyRested: true });
        } else {
          startRestTimer(
            restDur,
            nextIdx != null
              ? { advanceAfter: true, nextStationName: a.exercises[nextIdx]?.name || "" }
              : {},
          );
        }
      }
      refreshActionControlsUI({ smoothDial: false });
      updateStageBottomUI();
      updateTimerUI();
      updateTimerControlsUI();
      updatePauseBtnUI();
    }
  } else if (action === "dismiss-warmup-warn") {
    a.warmupWarnDismissed = true;
    renderPlayerScreen();
  } else if (action === "skip-block") {
    const curBlockIdx = a.exercises[a.i]?.idx;
    if (curBlockIdx === 0) a.warmupSkipped = true;
    const nextBlockStation = a.exercises.findIndex((ex, idx) => idx > a.i && ex.idx !== curBlockIdx);
    if (nextBlockStation >= 0) {
      a.i = nextBlockStation;
      delete a.editingSetIdx;
      initPrepPhase();
      savePlayerDraft();
      renderPlayerScreen();
      playerDialog.scrollTop = 0;
    } else {
      renderDebriefScreen();
    }
  } else if (action === "player-prev") {
    advancePlayerStation(-1);
  } else if (action === "player-next") {
    advancePlayerStation(1);
  } else if (btn.dataset.debrief) {
    a.debrief[btn.dataset.debrief] = Number(btn.dataset.value);
    renderDebriefScreen();
  } else if (btn.dataset.debriefZone) {
    const z = btn.dataset.debriefZone;
    const tags = a.debrief.sorenessTags;
    a.debrief.sorenessTags = tags.includes(z) ? tags.filter((x) => x !== z) : [...tags, z];
    renderDebriefScreen();
  } else if (action === "save-debrief") {
    const exercisesPayload = [];
    const groupedCoachEx = new Map();
    a.exercises.forEach((ex, idx) => {
      const logged = a.setsByIdx[idx].filter((s) => s.logged);
      if (!logged.length) return;
      const mappedSets = logged.map(({ reps, holdSec, loadKg, rpe, quality }) => ({
        reps,
        holdSec,
        loadKg,
        rpe,
        quality,
      }));
      if (ex.isCoachBlock) {
        const key = `${ex.idx}:${ex.id}`;
        const existing = groupedCoachEx.get(key);
        if (existing) {
          existing.sets.push(...mappedSets);
        } else {
          const entry = {
            id: ex.id,
            name: ex.name,
            pattern: ex.pattern,
            blockIdx: ex.idx,
            blockName: ex.block,
            loadEquipment: ex.loadEquipment || null,
            availableLoadsKg: Array.isArray(ex.availableLoadsKg) ? ex.availableLoadsKg : null,
            sets: mappedSets,
          };
          groupedCoachEx.set(key, entry);
          exercisesPayload.push(entry);
        }
      } else {
        exercisesPayload.push({
          id: ex.id,
          name: ex.name,
          pattern: ex.pattern,
          blockIdx: ex.idx,
          blockName: ex.block,
          loadEquipment: ex.loadEquipment || null,
          availableLoadsKg: Array.isArray(ex.availableLoadsKg) ? ex.availableLoadsKg : null,
          sets: mappedSets,
        });
      }
    });

    const coachBlocks = Array.isArray(a.session?.blocks)
      ? a.session.blocks.filter((b) => b?.isCoachBlock)
      : [];
    const blocksCompleted = coachBlocks.length > 0
      ? a.session.blocks
          .map((b, bIdx) => {
            if (!b?.isCoachBlock) return null;
            const completedRoundNums = new Set();
            a.exercises.forEach((ex, exIdx) => {
              if (ex.idx === bIdx && ex.round != null && a.setsByIdx[exIdx]?.some((s) => s.logged)) {
                completedRoundNums.add(ex.round);
              }
            });
            return {
              blockName: b.name,
              plannedRounds: b.rounds || 1,
              completedRounds: completedRoundNums.size,
              ...(b.restSecBetweenRounds != null ? { restSecBetweenRounds: b.restSecBetweenRounds } : {}),
            };
          })
          .filter(Boolean)
      : undefined;

    const orchSess = a.session.orchestratedSession;
    const payload = {
      id: a.sessionId || String(a.startedAt || Date.now()),
      plan: a.session.planId,
      ...(orchSess?.title ? { title: orchSess.title } : {}),
      ...(orchSess ? {
        completionSource: "planned_session",
        plannedDate: orchSess.date,
        plannedSessionId: orchSess.id || `fw-${orchSess.date}`,
      } : {}),
      ...(blocksCompleted ? { blocksCompleted } : {}),
      climbFocus: a.session.climbFocus || "full",
      variantId: a.session.variantId,
      effortId: a.session.effortId,
      fingerWorkoutId: a.session.fingerWorkoutId,
      phase: a.session.phase.id,
      weekNumber: a.session.weekNumber,
      format: a.debrief.format,
      benchmarkName: a.debrief.benchmarkName,
      targetRounds: a.debrief.targetRounds,
      roundsCompleted: a.debrief.roundsCompleted,
      extraReps: a.debrief.extraReps,
      finishSeconds: a.debrief.finishSeconds,
      readiness: {
        score: a.session.readiness.score,
        band: a.session.readiness.band,
      },
      sessionRpe: a.debrief.sessionRpe,
      rpeSource: "athlete",
      fatigue: a.debrief.fatigue,
      pump: a.debrief.pump,
      sorenessTags: a.debrief.sorenessTags,
      notes: a.debrief.notes,
      date: Date.now(),
      seconds: (() => {
        const minInput = Number(playerDialog.querySelector("#debrief-minutes")?.value);
        if (Number.isFinite(minInput) && minInput >= 1 && minInput <= 300) {
          return Math.round(minInput * 60);
        }
        return Math.max(60, Math.round(getSessionElapsedSeconds(a)));
      })(),
      exercises: exercisesPayload,
    };

    const commit = () => {
      const result = recordCompletedSession(state, payload);
      let nextState = result.state;
      const orchDate = a.session.orchestratedSession?.date;
      if (orchDate && nextState.orchestratedSchedule?.[orchDate]) {
        nextState = {
          ...nextState,
          orchestratedSchedule: {
            ...nextState.orchestratedSchedule,
            [orchDate]: {
              ...nextState.orchestratedSchedule[orchDate],
              completed: true,
              completedAt: new Date().toISOString(),
            },
          },
        };
      }
      state = nextState;
      persistState();
      return result;
    };

    try {
      const result = navigator.locks
        ? await navigator.locks.request("fieldwork.sessions", commit)
        : commit();

      delete a.debriefError;
      clearPlayerDraft();
      a.mode = "summary";
      a.savedResult = result;
      clearInterval(playerTimerId);
      playerTimerId = null;
      releaseScreenWakeLock();
      renderSummaryScreen(result);
      render();
      try {
        const loadEv = normalizeFieldworkSessionToLoadEvent(result.session, result);
        void syncBridge?.pushLoadAndNotes?.([loadEv], []);
      } catch {
        // non-blocking cross-app sync
      }
      if (coachSettings.apiKey) {
        generatePostSessionDebrief({ result, settings: coachSettings }).then((debrief) => {
          if (activePlayer && activePlayer.mode === "summary" && activePlayer.savedResult === result) {
            result.coachDebrief = debrief;
            renderSummaryScreen(result);
          }
        });
      }
    } catch (err) {
      const msg = err?.message || "Unexpected error saving session. Your logged sets are preserved.";
      a.debriefError = msg;
      savePlayerDraft();
      const errBox = $("#debrief-error", playerDialog);
      if (errBox) {
        errBox.hidden = false;
        const msgEl = $(".help", errBox);
        if (msgEl) msgEl.textContent = msg;
      }
      notice(msg);
    }
  } else if (action === "player-finish-close" || action === "player-finish-today") {
    stopPlayer();
    playerDialog.close();
    location.hash = "today";
    render();
  } else if (action === "player-finish-progress") {
    stopPlayer();
    playerDialog.close();
    location.hash = "progress";
    render();
  }
});

// ============================================================================
// Tactile Scrubber Dials & 2D Readiness Pad Pointer/Keyboard Interactions
// ============================================================================

function applyScrubberRatio(kind, ratio) {
  const clamped = Math.max(0, Math.min(1, ratio));
  if (kind === "minutes") {
    const nextMin = Math.round((15 + clamped * 75) / 5) * 5;
    if (nextMin !== sessionMinutes) {
      sessionMinutes = nextMin;
      persistState();
      render();
    }
  } else if (kind === "grade") {
    const idx = Math.round(clamped * (climbingGrades.length - 1));
    const nextGrade = climbingGrades[idx]?.id;
    if (nextGrade && nextGrade !== state.profile.climbingGrade) {
      state = {
        ...state,
        profile: { ...state.profile, climbingGrade: nextGrade, updatedAt: Date.now() },
      };
      manualSwaps = {};
      inspectedHoldKey = null;
      persistState();
      render();
    }
  } else if (kind === "difficulty") {
    const raw = -50 + clamped * 100;
    const nextPct = clampDifficultyScalePct(raw);
    if (nextPct !== sessionDifficultyScalePct) {
      setDifficultyScalePct(nextPct);
      customizeDirty = true;
      persistState();
      render();
    }
  }
}

function applyReadinessPadPointer(padEl, clientX, clientY) {
  const rect = padEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const rx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const ry = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  const nextSleep = Math.max(1, Math.min(5, Math.round(1 + rx * 4)));
  const nextEnergy = Math.max(1, Math.min(5, Math.round(1 + (1 - ry) * 4)));
  if (nextSleep !== checkIn.sleep || nextEnergy !== checkIn.energy) {
    checkIn.sleep = nextSleep;
    checkIn.energy = nextEnergy;
    writeStorage("checkin", checkIn);
    render();
  }
}

let activeDrag = null;

main.addEventListener("pointerdown", (ev) => {
  const padEl = ev.target.closest("#readiness-pad");
  if (
    padEl &&
    (ev.key === "ArrowLeft" || ev.key === "ArrowRight" || ev.key === "ArrowUp" || ev.key === "ArrowDown")
  ) {
    ev.preventDefault();
    const dx = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
    const dy = ev.key === "ArrowUp" ? 1 : ev.key === "ArrowDown" ? -1 : 0;
    const nextSleep = Math.max(1, Math.min(5, checkIn.sleep + dx));
    const nextEnergy = Math.max(1, Math.min(5, checkIn.energy + dy));
    if (nextSleep !== checkIn.sleep || nextEnergy !== checkIn.energy) {
      checkIn.sleep = nextSleep;
      checkIn.energy = nextEnergy;
      writeStorage("checkin", checkIn);
      render();
      $("#readiness-pad", main)?.focus({ preventScroll: true });
    }
    return;
  }
  const metroNode = ev.target.closest(".metro-node[data-station]");
  if (metroNode && currentStations.length) {
    let nextIdx = null;
    if (ev.key === "ArrowRight") nextIdx = Math.min(currentStations.length - 1, activeStationIdx + 1);
    else if (ev.key === "ArrowLeft") nextIdx = Math.max(0, activeStationIdx - 1);
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = currentStations.length - 1;
    if (nextIdx !== null) {
      ev.preventDefault();
      if (nextIdx !== activeStationIdx) {
        activeStationIdx = nextIdx;
        inspectedHoldKey = null;
        render();
      }
      const targetNode = main.querySelector(`.metro-node[data-station="${activeStationIdx}"]`);
      targetNode?.focus({ preventScroll: true });
      targetNode?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
      return;
    }
  }
  const track = ev.target.closest(".scrubber-track[data-track]");
  if (track) {
    ev.preventDefault();
    activeDrag = { type: "scrubber", kind: track.dataset.track, el: track };
    const rect = track.getBoundingClientRect();
    applyScrubberRatio(track.dataset.track, (ev.clientX - rect.left) / rect.width);
    return;
  }
  const pad = ev.target.closest("#readiness-pad");
  if (pad) {
    ev.preventDefault();
    activeDrag = { type: "pad", el: pad };
    applyReadinessPadPointer(pad, ev.clientX, ev.clientY);
  }
});

window.addEventListener("pointermove", (ev) => {
  if (!activeDrag) return;
  if (activeDrag.type === "scrubber") {
    const track = main.querySelector(`.scrubber-track[data-track="${activeDrag.kind}"]`) || activeDrag.el;
    const rect = track.getBoundingClientRect();
    applyScrubberRatio(activeDrag.kind, (ev.clientX - rect.left) / rect.width);
  } else if (activeDrag.type === "pad") {
    const pad = $("#readiness-pad", main) || activeDrag.el;
    applyReadinessPadPointer(pad, ev.clientX, ev.clientY);
  }
});

window.addEventListener("pointerup", () => {
  activeDrag = null;
});
window.addEventListener("pointercancel", () => {
  activeDrag = null;
});

main.addEventListener(
  "wheel",
  (ev) => {
    const track = ev.target.closest(".scrubber-track[data-track]");
    if (!track) return;
    const kind = track.dataset.track;
    const delta = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : -ev.deltaY;
    if (!delta) return;
    ev.preventDefault();
    const step = delta > 0 ? 1 : -1;
    if (kind === "difficulty") {
      setDifficultyScalePct(sessionDifficultyScalePct + step * 5);
      customizeDirty = true;
      persistState();
      render();
    } else if (kind === "minutes") {
      sessionMinutes = Math.max(15, Math.min(90, sessionMinutes + step * 5));
      customizeDirty = true;
      persistState();
      render();
    } else if (kind === "grade") {
      const idx = Math.max(0, climbingGrades.findIndex((g) => g.id === gradeById(state.profile.climbingGrade).id));
      const next = climbingGrades[Math.max(0, Math.min(climbingGrades.length - 1, idx + step))];
      if (next) {
        state = { ...state, profile: { ...state.profile, climbingGrade: next.id, updatedAt: Date.now() } };
        manualSwaps = {};
        inspectedHoldKey = null;
        customizeDirty = true;
        persistState();
        render();
      }
    }
  },
  { passive: false },
);

// ============================================================================
// Main Render & Global Shortcuts
// ============================================================================

let metroScrollObserver = null;

function attachMetroScrollHints() {
  metroScrollObserver?.disconnect();
  metroScrollObserver = null;
  if (
    typeof CSS === "undefined" ||
    CSS.supports?.("animation-timeline", "scroll()") ||
    typeof IntersectionObserver === "undefined"
  ) {
    return;
  }
  const track = $(".metro-track", main);
  const first = track?.firstElementChild;
  const last = track?.lastElementChild;
  if (!track || !first || !last || first === last) return;
  metroScrollObserver = new IntersectionObserver(
    (entries) => {
      for (const { target, intersectionRatio } of entries) {
        track.classList?.toggle?.(
          target === first ? "more-start" : "more-end",
          intersectionRatio < 1,
        );
      }
    },
    { root: track, threshold: 1, rootMargin: "1px" },
  );
  metroScrollObserver.observe(first);
  metroScrollObserver.observe(last);
}

function render() {
  syncMesocycleWeekIfNeeded();
  const r = currentRoute();
  clearStage3D();

  document.querySelectorAll("nav.command-dock a[data-nav]").forEach((a) => {
    if (a.dataset.nav === r) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  const titles = {
    today: "Today Cockpit",
    program: "Program Wave",
    progress: "Progress Studio",
    library: "Exercise Library",
  };
  document.title = `Fieldwork — ${titles[r]}`;
  main.innerHTML =
    r === "today"
      ? renderTodayView()
      : r === "program"
        ? renderProgramView()
        : r === "progress"
          ? renderProgressView()
          : renderLibraryView();

  if (r === "today" && !playerDialog.open) {
    const activeEx = currentStations[activeStationIdx];
    const stage3d = $("#stage-3d", main);
    if (activeEx && stage3d) {
      mount3DInto(stage3d, activeEx.id, "stage", { targetRpe: activeEx.targetRpe });
    }
    attachMetroScrollHints();
  } else if (r === "library") {
    const searchEl = $("#search");
    if (searchEl) searchEl.value = query;
  }
}

function navigateRender() {
  const focusHeading = () => {
    ($("#view-heading", main) || main)?.focus({ preventScroll: true });
  };
  if (
    typeof document.startViewTransition === "function" &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    const transition = document.startViewTransition(() => render());
    transition.finished?.finally(focusHeading);
  } else {
    render();
    focusHeading();
  }
}

function cycleSorenessZone(zoneId) {
  const cur = Number(checkIn.soreness[zoneId] || 0);
  const next = (cur + 1) % 4;
  if (next === 0) delete checkIn.soreness[zoneId];
  else checkIn.soreness[zoneId] = next;
  writeStorage("checkin", checkIn);
  render();
}

// Global keyboard shortcuts (⌘K / Ctrl+K + Action Mode player keys)
window.addEventListener("keydown", (ev) => {
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") {
    ev.preventDefault();
    if (cmdkDialog.open) cmdkDialog.close();
    else openCmdk();
    return;
  }

  if (
    playerDialog.open &&
    !viewerDialog.open &&
    !cmdkDialog?.open &&
    !$(".stage-info-dialog", playerDialog)?.open &&
    activePlayer &&
    !activePlayer.confirmExit &&
    activePlayer.mode !== "debrief" &&
    activePlayer.mode !== "summary"
  ) {
    const tag = ev.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (ev.code === "Space") {
      ev.preventDefault();
      if (activePlayer.mode === "prep") {
        playChime("go");
        startWorkPhase();
      } else if (activePlayer.mode === "ready") {
        startPrepPhase();
      } else if (activePlayer.mode !== "done" && activePlayer.mode !== "reps") {
        activePlayer.paused ? resumePlayer() : pausePlayer();
        updatePauseBtnUI();
        updateTimerUI();
      }
    } else if (ev.key.toLowerCase() === "r") {
      ev.preventDefault();
      startRestTimer(activePlayer.exercises[activePlayer.i]?.restSec || 60);
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      advancePlayerStation(1);
    } else if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      advancePlayerStation(-1);
    }
  }
});

// Header controls
document.querySelector(".header")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button");
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === "toggle-theme") {
    applyTheme(theme === "dark" ? "light" : "dark");
  } else if (action === "open-profile") {
    showProfileModal();
  } else if (action === "open-cmdk") {
    openCmdk();
  } else if (action === "open-coach-settings") {
    openCoachSettingsModal();
  } else if (action === "focus-readiness") {
    readinessDrawerOpen = true;
    if (currentRoute() !== "today") location.hash = "today";
    else render();
    setTimeout(() => {
      $("#readiness-studio")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 40);
  }
});

// Readiness & Customize drawer toggle persistence
main.addEventListener(
  "toggle",
  (e) => {
    if (e.target.id === "readiness-studio") {
      readinessDrawerOpen = e.target.open;
    } else if (e.target.id === "customize-drawer") {
      customizeDrawerOpen = e.target.open;
    }
  },
  true,
);

// Home Coach composer submit (IME-safe)
main.addEventListener("submit", (ev) => {
  const form = ev.target.closest?.('form[data-coach-form="home"]');
  if (!form) return;
  ev.preventDefault();
  const input = $("#coach-input", form);
  const text = input?.value?.trim();
  if (!text) return;
  coachPanelOpen = true;
  input.value = "";
  handleCoachMessage(text, "home");
});

// Keyboard accessibility for SVG body zones, interactive board holds, scrubbers, and mountain wave
main.addEventListener("keydown", (ev) => {
  const anatomyEl = ev.target.closest("[data-anatomy-muscle]");
  if (anatomyEl && (ev.key === "Enter" || ev.key === " ")) {
    ev.preventDefault();
    anatomyEl.click();
    return;
  }
  const zoneEl = ev.target.closest(".body-zone[data-zone]");
  if (zoneEl && (ev.key === "Enter" || ev.key === " ")) {
    ev.preventDefault();
    cycleSorenessZone(zoneEl.dataset.zone);
    return;
  }
  const holdHit = ev.target.closest(".bm-hold-hit[data-hold-key]");
  if (holdHit && (ev.key === "Enter" || ev.key === " ")) {
    ev.preventDefault();
    inspectedHoldKey = holdHit.dataset.holdKey;
    render();
    return;
  }
  const waveNode = ev.target.closest("[data-wave-week]");
  if (waveNode && (ev.key === "Enter" || ev.key === " ")) {
    ev.preventDefault();
    selectedWeek = Number(waveNode.dataset.waveWeek);
    render();
    return;
  }
  const padEl = ev.target.closest("#readiness-pad");
  if (
    padEl &&
    (ev.key === "ArrowLeft" || ev.key === "ArrowRight" || ev.key === "ArrowUp" || ev.key === "ArrowDown")
  ) {
    ev.preventDefault();
    const dx = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
    const dy = ev.key === "ArrowUp" ? 1 : ev.key === "ArrowDown" ? -1 : 0;
    const nextSleep = Math.max(1, Math.min(5, checkIn.sleep + dx));
    const nextEnergy = Math.max(1, Math.min(5, checkIn.energy + dy));
    if (nextSleep !== checkIn.sleep || nextEnergy !== checkIn.energy) {
      checkIn.sleep = nextSleep;
      checkIn.energy = nextEnergy;
      writeStorage("checkin", checkIn);
      render();
      $("#readiness-pad", main)?.focus({ preventScroll: true });
    }
    return;
  }
  const metroNode = ev.target.closest(".metro-node[data-station]");
  if (metroNode && currentStations.length) {
    let nextIdx = null;
    if (ev.key === "ArrowRight") nextIdx = Math.min(currentStations.length - 1, activeStationIdx + 1);
    else if (ev.key === "ArrowLeft") nextIdx = Math.max(0, activeStationIdx - 1);
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = currentStations.length - 1;
    if (nextIdx !== null) {
      ev.preventDefault();
      if (nextIdx !== activeStationIdx) {
        activeStationIdx = nextIdx;
        inspectedHoldKey = null;
        render();
      }
      const targetNode = main.querySelector(`.metro-node[data-station="${activeStationIdx}"]`);
      targetNode?.focus({ preventScroll: true });
      targetNode?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
      return;
    }
  }
  const track = ev.target.closest(".scrubber-track[data-track]");
  if (track && (ev.key === "ArrowLeft" || ev.key === "ArrowRight" || ev.key === "Home" || ev.key === "End")) {
    ev.preventDefault();
    const dir = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
    const trackKind = track.dataset.track;
    if (trackKind === "minutes") {
      sessionMinutes =
        ev.key === "Home" ? 15 : ev.key === "End" ? 90 : Math.max(15, Math.min(90, sessionMinutes + dir * 5));
      persistState();
      render();
      main.querySelector('.scrubber-track[data-track="minutes"]')?.focus({ preventScroll: true });
    } else if (trackKind === "grade") {
      const idx = Math.max(0, climbingGrades.findIndex((g) => g.id === gradeById(state.profile.climbingGrade).id));
      const targetIdx =
        ev.key === "Home"
          ? 0
          : ev.key === "End"
            ? climbingGrades.length - 1
            : Math.max(0, Math.min(climbingGrades.length - 1, idx + dir));
      const next = climbingGrades[targetIdx];
      if (next) {
        state = { ...state, profile: { ...state.profile, climbingGrade: next.id, updatedAt: Date.now() } };
        manualSwaps = {};
        inspectedHoldKey = null;
        persistState();
        render();
        main.querySelector('.scrubber-track[data-track="grade"]')?.focus({ preventScroll: true });
      }
    } else if (trackKind === "difficulty") {
      const nextPct =
        ev.key === "Home" ? -50 : ev.key === "End" ? 50 : sessionDifficultyScalePct + dir * 5;
      setDifficultyScalePct(nextPct);
      customizeDirty = true;
      persistState();
      render();
      main.querySelector('.scrubber-track[data-track="difficulty"]')?.focus({ preventScroll: true });
    }
  }
});

main.addEventListener("click", (ev) => {
  // Interactive Beastmaker hold clicks on #stage-board
  const holdHit = ev.target.closest(".bm-hold-hit[data-hold-key]");
  if (holdHit) {
    inspectedHoldKey = holdHit.dataset.holdKey;
    render();
    return;
  }

  // Clickable Mountain-Profile Mesocycle Wave nodes
  const waveNode = ev.target.closest("[data-wave-week]");
  if (waveNode) {
    selectedWeek = Number(waveNode.dataset.waveWeek);
    render();
    return;
  }

  // Interactive anatomy muscle picker regions (#library)
  const anatomyHit = ev.target.closest("[data-anatomy-muscle]");
  if (anatomyHit) {
    const mId = anatomyHit.dataset.anatomyMuscle;
    if (libraryMuscles.includes(mId)) {
      libraryMuscles = libraryMuscles.filter((x) => x !== mId);
    } else {
      libraryMuscles = [...libraryMuscles, mId];
    }
    libraryMuscle = libraryMuscles[0] || "all";
    const sel = $("#library-muscle");
    if (sel) sel.value = libraryMuscle;
    syncLibraryViewPanels();
    return;
  }

  // Body & Hand/Pulley soreness zone toggles
  const zoneEl = ev.target.closest("[data-zone]");
  if (zoneEl) {
    cycleSorenessZone(zoneEl.dataset.zone);
    return;
  }

  const btn = ev.target.closest("button");
  if (!btn) return;
  const d = btn.dataset;

  if (d.station !== undefined) {
    activeStationIdx = Number(d.station);
    inspectedHoldKey = null;
    render();
  } else if (d.action === "clear-hold-inspect") {
    inspectedHoldKey = null;
    render();
  } else if (d.quickSwap) {
    const [origId, targetId] = d.quickSwap.split(":");
    manualSwaps[origId] = targetId;
    inspectedHoldKey = null;
    render();
    notice("Station swapped to inspected hold.");
  } else if (d.action === "resume-draft") {
    const draft = loadPlayerDraft();
    if (draft) resumeSessionFromDraft(draft);
    else render();
  } else if (d.action === "discard-draft") {
    clearPlayerDraft();
    render();
    notice("Unsaved draft discarded.");
  } else if (d.action === "open-profile") {
    showProfileModal();
  } else if (d.action === "open-coach-settings") {
    openCoachSettingsModal();
  } else if (d.action === "memorize-candidate" && d.memoryId) {
    const cand = pendingMemoryCandidates.find((c) => c.id === d.memoryId);
    if (cand) {
      confirmMemoryCandidate(cand);
      render();
      notice("Saved to Coach Memory.");
    }
  } else if (d.action === "edit-memory-candidate" && d.memoryId) {
    const cand = pendingMemoryCandidates.find((c) => c.id === d.memoryId);
    if (cand) {
      const edited = typeof window.prompt === "function" ? window.prompt("Edit memory fact:", cand.fact) : cand.fact;
      if (edited && edited.trim()) {
        confirmMemoryCandidate(cand, edited.trim());
        render();
        notice("Saved edited memory.");
      }
    }
  } else if (d.action === "dismiss-memory-candidate" && d.memoryId) {
    pendingMemoryCandidates = pendingMemoryCandidates.filter((c) => c.id !== d.memoryId);
    render();
  } else if (d.action === "save-inline-exercise-log" && d.exId) {
    const setsCount = Math.max(1, Math.min(12, Math.round(Number($("#inline-log-sets", main)?.value || 3))));
    const valEl = $("#inline-log-val", main);
    const isHold = valEl?.dataset.isHold === "1";
    const valNum = Math.max(1, Math.round(Number(valEl?.value || (isHold ? 20 : 8))));
    const loadRaw = $("#inline-log-load", main)?.value?.trim();
    const loadNum = loadRaw !== "" && loadRaw != null && Number.isFinite(Number(loadRaw)) ? Number(loadRaw) : null;
    const rpeNum = Math.max(5, Math.min(10, Number($("#inline-log-rpe", main)?.value || 7)));
    const activeEx = currentStations.find((s) => s.id === d.exId) || getExerciseById(d.exId);
    const sets = Array.from({ length: setsCount }, () => ({
      ...(isHold ? { holdSec: valNum } : { reps: valNum }),
      ...(loadNum != null ? { loadKg: loadNum } : {}),
      rpe: rpeNum,
      quality: rpeNum >= 9 ? "grind" : "clean",
    }));
    const res = recordExerciseLog(state, {
      exerciseId: d.exId,
      name: activeEx?.name || d.exId,
      planId: sessionPlanId,
      blockIdx: activeEx?.blockIdx ?? 1,
      loadEquipment: activeEx?.loadEquipment || null,
      availableLoadsKg: Array.isArray(activeEx?.availableLoadsKg) ? activeEx.availableLoadsKg : null,
      targetRpe: activeEx?.targetRpe ?? 7,
      sets,
      date: Date.now(),
    });
    state = res.state;
    persistState();
    render();
    notice(res.change?.summary ? `Logged ${activeEx?.name || d.exId}: ${res.change.summary}` : "Exercise logged.");
  } else if (d.action === "delete-coach-memory" && d.memoryId) {
    deleteCoachMemory(d.memoryId);
    render();
    notice("Removed Coach Memory.");
  } else if (d.action === "dismiss-quickstart") {
    quickstartDismissed = true;
    writeStorage("quickstartDismissed", true);
    render();
  } else if (d.action === "toggle-customize") {
    customizeDrawerOpen = !customizeDrawerOpen;
    render();
  } else if (d.action === "coach-apply-custom") {
    const gear = getEffectiveSessionGear();
    const gearLabel =
      sessionGearMode === "bodyweight" || !gear.length
        ? "bodyweight only"
        : gear.map((id) => equipment.find((e) => e.id === id)?.name || id).join(", ");
    const prompt = `Tailor a ${sessionMinutes}-minute ${titleFor[sessionPlanId] || sessionPlanId} session (grade ${state.profile.climbingGrade || "7a"}) using ${gearLabel}.`;
    handleCoachMessage(prompt, "home", {
      explicitConfig: {
        planId: sessionPlanId,
        minutes: sessionMinutes,
        variantId: sessionVariant,
        effortId: sessionEffort,
        fingerWorkoutId: sessionFingerWorkout,
        climbingGrade: state.profile.climbingGrade,
        gearMode: sessionGearMode,
        equipmentIds: gear,
      },
    });
  } else if (d.quickstartPlan) {
    sessionPlanId = d.quickstartPlan;
    activeStationIdx = -1;
    inspectedHoldKey = null;
    manualSwaps = {};
    coachStationOverrides = {};
    coachAddedExercises = [];
    persistState();
    const gear = getEffectiveSessionGear();
    const gearLabel =
      sessionGearMode === "bodyweight" || !gear.length
        ? "bodyweight"
        : gear.map((id) => equipment.find((e) => e.id === id)?.name || id).join(", ");
    handleCoachMessage(
      `Build a ${sessionMinutes}-minute ${titleFor[sessionPlanId] || sessionPlanId} session using ${gearLabel}.`,
      "home",
      {
        explicitConfig: {
          planId: sessionPlanId,
          minutes: sessionMinutes,
          variantId: sessionVariant,
          effortId: sessionEffort,
          fingerWorkoutId: sessionFingerWorkout,
          climbingGrade: state.profile.climbingGrade,
          gearMode: sessionGearMode,
          equipmentIds: gear,
        },
      },
    );
  } else if (d.quickstartMinutes !== undefined) {
    sessionMinutes = Number(d.quickstartMinutes);
    persistState();
    const gear = getEffectiveSessionGear();
    const gearLabel =
      sessionGearMode === "bodyweight" || !gear.length
        ? "bodyweight"
        : gear.map((id) => equipment.find((e) => e.id === id)?.name || id).join(", ");
    handleCoachMessage(
      `Adjust my ${titleFor[sessionPlanId] || sessionPlanId} session to ${sessionMinutes} minutes using ${gearLabel}.`,
      "home",
      {
        explicitConfig: {
          planId: sessionPlanId,
          minutes: sessionMinutes,
          variantId: sessionVariant,
          effortId: sessionEffort,
          fingerWorkoutId: sessionFingerWorkout,
          climbingGrade: state.profile.climbingGrade,
          gearMode: sessionGearMode,
          equipmentIds: gear,
        },
      },
    );
  } else if (d.quickMinutes !== undefined) {
    sessionMinutes = Number(d.quickMinutes);
    persistState();
    render();
  } else if (d.coachPrompt) {
    coachPanelOpen = true;
    handleCoachMessage(d.coachPrompt, "home");
  } else if (d.action === "toggle-coach-panel") {
    coachPanelOpen = !coachPanelOpen;
    render();
  } else if (d.progressTimeframe) {
    progressTimeframe = d.progressTimeframe;
    progressDigest = null;
    render();
  } else if (d.action === "toggle-all-prs") {
    showAllPrs = !showAllPrs;
    render();
  } else if (d.action === "refresh-progress-digest") {
    if (!progressDigestBusy) {
      progressDigestBusy = true;
      render();
      generateCoachProgressDigest({
        state,
        timeframe: progressTimeframe,
        settings: coachSettings,
      })
        .then((digest) => {
          progressDigest = digest;
        })
        .finally(() => {
          progressDigestBusy = false;
          render();
        });
    }
  } else if (d.action === "open-active-demo") {
    showDemoModal(currentStations[activeStationIdx]);
  } else if (d.action === "swap-active") {
    showSwapModal(currentStations[activeStationIdx], false);
  } else if (d.checkin) {
    checkIn[d.checkin] = Number(d.value);
    writeStorage("checkin", checkIn);
    render();
  } else if (d.action === "clear-soreness") {
    checkIn.soreness = {};
    writeStorage("checkin", checkIn);
    render();
  } else if (d.action === "clear-library-muscles") {
    libraryMuscles = [];
    libraryMuscle = "all";
    const sel = $("#library-muscle");
    if (sel) sel.value = "all";
    syncLibraryViewPanels();
  } else if (d.setMuscleRole) {
    libraryMuscleRole = d.setMuscleRole === "primary" ? "primary" : "all";
    syncLibraryViewPanels();
  } else if (d.setAnatomySex) {
    const nextSex = normalizeAnatomySex(d.setAnatomySex);
    state = { ...state, profile: { ...state.profile, anatomySex: nextSex, updatedAt: Date.now() } };
    persistState();
    const panel = $(".library-anatomy-panel");
    if (panel) panel.innerHTML = renderLibraryAnatomyPanelInner();
    for (const hud of document.querySelectorAll(".vitruvian-muscle-hud")) {
      if (hud?.dataset?.vitruvianExercise) {
        hud.innerHTML = renderVitruvianMuscleOverlaySVG(hud.dataset.vitruvianExercise, {
          sex: nextSex,
          difficultyScalePct: sessionDifficultyScalePct,
          compact: hud.dataset.slot === "player",
        });
      }
    }
  } else if (d.toggleBlock !== undefined) {
    const bIdx = Number(d.toggleBlock);
    if (bIdx >= 0 && bIdx <= 2) {
      const next = [...includedBlocks];
      next[bIdx] = !next[bIdx];
      if (!next.some(Boolean)) {
        notice("Keep at least one block active.");
      } else {
        includedBlocks = next;
        activeStationIdx = -1;
        persistState();
        render();
      }
    }
  } else if (d.blockPreset === "warmup-only") {
    includedBlocks = [true, false, false];
    activeStationIdx = -1;
    persistState();
    render();
  } else if (d.blockPreset === "full") {
    includedBlocks = [true, true, true];
    activeStationIdx = -1;
    persistState();
    render();
  } else if (d.plan) {
    if (d.plan === "fingers") {
      sessionPlanId = "climb";
      sessionClimbFocus = "fingers";
    } else {
      sessionPlanId = d.plan;
    }
    activeStationIdx = -1;
    inspectedHoldKey = null;
    manualSwaps = {};
    coachStationOverrides = {};
    coachAddedExercises = [];
    customizeDirty = true;
    persistState();
    render();
  } else if (d.climbFocus) {
    sessionClimbFocus = d.climbFocus === "fingers" ? "fingers" : "full";
    state.profile.climbFocus = sessionClimbFocus;
    activeStationIdx = -1;
    inspectedHoldKey = null;
    manualSwaps = {};
    coachStationOverrides = {};
    coachAddedExercises = [];
    customizeDirty = true;
    persistState();
    render();
  } else if (d.fingerWorkout) {
    sessionFingerWorkout = d.fingerWorkout;
    state.profile.fingerWorkout = d.fingerWorkout;
    activeStationIdx = -1;
    inspectedHoldKey = null;
    coachStationOverrides = {};
    coachAddedExercises = [];
    customizeDirty = true;
    persistState();
    render();
  } else if (d.variant) {
    sessionVariant = d.variant;
    activeStationIdx = -1;
    coachStationOverrides = {};
    coachAddedExercises = [];
    customizeDirty = true;
    persistState();
    render();
  } else if (d.effort) {
    setEffortAndSyncScale(d.effort);
    customizeDirty = true;
    persistState();
    render();
  } else if (d.difficultyDelta) {
    setDifficultyScalePct(sessionDifficultyScalePct + Number(d.difficultyDelta));
    customizeDirty = true;
    persistState();
    render();
  } else if (d.hsStage) {
    state.profile.handstandStage = d.hsStage;
    customizeDirty = true;
    persistState();
    render();
  } else if (d.delta) {
    sessionMinutes = Math.max(15, Math.min(90, sessionMinutes + Number(d.delta)));
    customizeDirty = true;
    persistState();
    render();
  } else if (d.gradeDelta) {
    const idx = Math.max(0, climbingGrades.findIndex((g) => g.id === gradeById(state.profile.climbingGrade).id));
    const next = climbingGrades[Math.max(0, Math.min(climbingGrades.length - 1, idx + Number(d.gradeDelta)))];
    if (next) {
      state = { ...state, profile: { ...state.profile, climbingGrade: next.id, updatedAt: Date.now() } };
      manualSwaps = {};
      inspectedHoldKey = null;
      customizeDirty = true;
      persistState();
      render();
    }
  } else if (d.gear) {
    coachStationOverrides = {};
    coachAddedExercises = [];
    customizeDirty = true;
    if (d.gear === "none") {
      if (sessionGearMode === "bodyweight") {
        if (sessionEquipment.length) {
          sessionGearMode = "equipment";
        } else {
          notice("Bodyweight only mode is active for today's main block.");
        }
      } else {
        sessionGearMode = "bodyweight";
        includeBodyweight = true;
        notice("Bodyweight only mode for today's main block. Your saved equipment inventory stays intact.");
      }
    } else {
      sessionGearMode = "equipment";
      const cur = sessionEquipment;
      let nextGear = cur;
      if (cur.includes(d.gear)) {
        nextGear = cur.filter((x) => x !== d.gear);
        if (!nextGear.length) {
          sessionGearMode = "bodyweight";
          includeBodyweight = true;
        }
        if (d.gear === "bm1000" && activeBoardView === "1000") {
          activeBoardView = nextGear.includes("bm2000") ? "2000" : null;
        } else if (d.gear === "bm2000" && activeBoardView === "2000") {
          activeBoardView = nextGear.includes("bm1000") ? "1000" : null;
        }
      } else {
        if (d.gear === "bm1000" || d.gear === "bm2000") {
          activeBoardView = d.gear === "bm2000" ? "2000" : "1000";
          const otherBoards = cur.filter((x) => x === "bm1000" || x === "bm2000");
          const nonBoards = cur.filter((x) => x !== "bm1000" && x !== "bm2000");
          nextGear = [d.gear, ...otherBoards, ...nonBoards];
        } else {
          nextGear = [...cur, d.gear];
        }
      }
      sessionEquipment = nextGear;
      // Keep owned profile equipment in sync with newly added gear
      const owned = new Set(state.profile.equipment);
      if (nextGear.includes(d.gear)) owned.add(d.gear);
      state = {
        ...state,
        profile: { ...state.profile, equipment: [...owned], updatedAt: Date.now() },
      };
    }
    inspectedHoldKey = null;
    persistState();
    render();
  } else if (d.boardView === "1000" || d.boardView === "2000") {
    const targetId = d.boardView === "2000" ? "bm2000" : "bm1000";
    sessionGearMode = "equipment";
    const cur = sessionEquipment;
    const otherBoards = cur.filter((x) => (x === "bm1000" || x === "bm2000") && x !== targetId);
    const nonBoards = cur.filter((x) => x !== "bm1000" && x !== "bm2000");
    sessionEquipment = [targetId, ...otherBoards, ...nonBoards];
    activeBoardView = d.boardView;
    const owned = new Set(state.profile.equipment);
    owned.add(targetId);
    state = {
      ...state,
      profile: {
        ...state.profile,
        equipment: [...owned],
        updatedAt: Date.now(),
      },
    };
    inspectedHoldKey = null;
    persistState();
    render();
  } else if (d.demo !== undefined) {
    showDemoModal(shownExercises[Number(d.demo)]);
  } else if (d.action === "start") {
    openEquipPrompt();
  } else if (d.action === "set-active-week") {
    const wkNum = Number(d.week);
    if (Number.isFinite(wkNum)) {
      const clampedWk = Math.max(1, Math.min(state.mesocycle.weeks.length, Math.round(wkNum)));
      state = {
        ...state,
        mesocycle: { ...state.mesocycle, currentWeek: clampedWk, manualWeekSetAt: Date.now() },
      };
      selectedWeek = clampedWk;
      persistState();
      render();
      notice(`Active mesocycle moved to Week ${clampedWk}.`);
    }
  } else if (d.action === "load-coach-plan-session") {
    const sessions = getCoachPlanEntries();
    const targetDate = d.coachPlanDate;
    const idx = Number(d.coachPlanIdx || 0);
    const target =
      (targetDate ? sessions.find((s) => s.date === targetDate) : null) ||
      sessions[idx] ||
      sessions[0];
    if (target) {
      applyOrchestratedSessionToCockpit(target, { persist: true, userPicked: true });
      if (currentRoute() !== "today") location.hash = "#today";
      else render();
      notice("Loaded planned session into Today.");
    }
  } else if (d.action === "regen-wave") {
    if (hasActiveCoachSchedule(state)) {
      const ok = typeof window.confirm === "function"
        ? window.confirm("An active MCP Coach Plan schedule exists. Replace it with a new local 5-week wave?")
        : true;
      if (!ok) return;
    }
    state = {
      ...state,
      mesocycle: generateMesocycle(state.profile, state.sessions, Date.now()),
      ...(state.orchestratedSchedule && Object.keys(state.orchestratedSchedule).length > 0
        ? { orchestratedSchedule: stampLocalAthleteScheduleEntries(state) }
        : {}),
    };
    selectedWeek = 1;
    persistState();
    render();
    notice("Generated a fresh 5-week mesocycle wave.");
  } else if (d.loadDay) {
    const loadDate = d.loadDate || "";
    const schedEntry = loadDate ? state.orchestratedSchedule?.[loadDate] : null;
    if (isActiveScheduleEntry(schedEntry)) {
      applyOrchestratedSessionToCockpit(schedEntry, { persist: true, userPicked: true });
      location.hash = "today";
      render();
      notice(`Loaded ${schedEntry.title || "MCP session"} into Cockpit.`);
      return;
    }
    const [wNum, dayIdx] = d.loadDay.split(":").map(Number);
    const wk = state.mesocycle.weeks.find((w) => w.week === wNum);
    const day = wk?.days?.find((x, idx) => (Number.isInteger(Number(x?.dayIndex)) ? Number(x.dayIndex) : idx) === dayIdx) ?? wk?.days?.[dayIdx];
    if (day && !day.isRest) {
      activeOrchestratedDate = null;
      userPickedOrchestratedDate = false;
      if (day.planId === "fingers") {
        sessionPlanId = "climb";
        sessionClimbFocus = "fingers";
      } else if (plans.some((p) => p.id === day.planId)) {
        sessionPlanId = day.planId;
        if (day.planId === "climb") sessionClimbFocus = day.climbFocus === "fingers" ? "fingers" : "full";
      }
      sessionVariant = sessionVariants.some((v) => v.id === day.variantId) ? day.variantId : "classic";
      if (day.fingerWorkoutId) sessionFingerWorkout = day.fingerWorkoutId;
      const rawMins = day.minutes != null && day.minutes !== "" ? Number(day.minutes) : NaN;
      if (Number.isFinite(rawMins) && rawMins > 0) {
        sessionMinutes = Math.max(15, Math.min(90, Math.round(rawMins)));
      }
      activeStationIdx = -1;
      inspectedHoldKey = null;
      manualSwaps = {};
      coachStationOverrides = {};
      coachAddedExercises = [];
      persistState();
      location.hash = "today";
      render();
      notice(`Loaded ${day.title} into Cockpit.`);
    }
  } else if (d.action === "export-backup") {
    const json = exportBackup(state);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fieldwork-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice("Backup downloaded.");
  }
});

// Live hover & keyboard focus readout on the interactive #library anatomy atlas
function findAnatomyHoverTarget(node) {
  const reg = node?.closest?.("[data-anatomy-muscle]");
  if (!reg) return null;
  return reg.closest?.(".library-anatomy-panel") ? reg : null;
}

main.addEventListener("mouseover", (ev) => {
  const reg = findAnatomyHoverTarget(ev.target);
  if (reg?.dataset?.anatomyMuscle) {
    updateAnatomyHoverReadout(reg.dataset.anatomyMuscle);
  }
});
main.addEventListener("mouseout", (ev) => {
  const fromReg = findAnatomyHoverTarget(ev.target);
  if (!fromReg) return;
  const toReg = findAnatomyHoverTarget(ev.relatedTarget);
  if (!toReg) {
    updateAnatomyHoverReadout(null);
  }
});
main.addEventListener("focusin", (ev) => {
  const reg = findAnatomyHoverTarget(ev.target);
  if (reg?.dataset?.anatomyMuscle) {
    updateAnatomyHoverReadout(reg.dataset.anatomyMuscle);
  }
});
main.addEventListener("focusout", (ev) => {
  const fromReg = findAnatomyHoverTarget(ev.target);
  if (!fromReg) return;
  const toReg = findAnatomyHoverTarget(ev.relatedTarget);
  if (!toReg) {
    updateAnatomyHoverReadout(null);
  }
});

main.addEventListener("input", (e) => {
  if (e.target.id === "search") {
    query = e.target.value;
    syncLibraryViewPanels();
  }
});

main.addEventListener("change", async (e) => {
  const id = e.target.id;
  if (
    id === "library-plan" ||
    id === "library-block" ||
    id === "library-muscle" ||
    id === "library-tier" ||
    id === "library-difficulty" ||
    id === "library-stimulus"
  ) {
    if (id === "library-plan") libraryPlan = e.target.value;
    else if (id === "library-block") libraryBlock = e.target.value;
    else if (id === "library-muscle") {
      libraryMuscle = e.target.value;
      libraryMuscles = libraryMuscle === "all" ? [] : [libraryMuscle];
    } else if (id === "library-difficulty") libraryDifficulty = e.target.value;
    else if (id === "library-stimulus") libraryStimulus = e.target.value;
    else libraryTier = e.target.value;
    syncLibraryViewPanels();
  } else if (id === "import-backup-input") {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = importBackup(text);
      if (!res.ok) {
        notice(res.error || "Invalid backup file.");
        return;
      }
      const prevState = state;
      const prevPlanId = sessionPlanId;
      const prevClimbFocus = sessionClimbFocus;
      const prevMinutes = sessionMinutes;
      const prevFingerWorkout = sessionFingerWorkout;
      const prevWeek = selectedWeek;
      const prevStationIdx = activeStationIdx;
      const prevEquipment = sessionEquipment;
      const prevGearMode = sessionGearMode;
      const prevBoardView = activeBoardView;
      const prevManualSwaps = manualSwaps;
      const prevCoachOverrides = coachStationOverrides;
      const prevCoachAdded = coachAddedExercises;
      state = res.state;
      sessionPlanId = state.profile.primaryPlan;
      sessionClimbFocus = state.profile.climbFocus === "fingers" ? "fingers" : "full";
      sessionMinutes = state.profile.sessionMinutes;
      sessionFingerWorkout = state.profile.fingerWorkout || sessionFingerWorkout;
      selectedWeek = state.mesocycle.currentWeek;
      activeStationIdx = -1;
      manualSwaps = {};
      coachStationOverrides = {};
      coachAddedExercises = [];
      sessionEquipment = [...(state.profile.equipment || [])];
      sessionGearMode = sessionEquipment.length ? "equipment" : "bodyweight";
      const firstBoard = sessionEquipment.find((eqId) => eqId === "bm1000" || eqId === "bm2000");
      activeBoardView = firstBoard === "bm2000" ? "2000" : firstBoard === "bm1000" ? "1000" : null;
      try {
        render();
        persistState();
      } catch (renderErr) {
        state = prevState;
        sessionPlanId = prevPlanId;
        sessionClimbFocus = prevClimbFocus;
        sessionMinutes = prevMinutes;
        sessionFingerWorkout = prevFingerWorkout;
        selectedWeek = prevWeek;
        activeStationIdx = prevStationIdx;
        sessionEquipment = prevEquipment;
        sessionGearMode = prevGearMode;
        activeBoardView = prevBoardView;
        manualSwaps = prevManualSwaps;
        coachStationOverrides = prevCoachOverrides;
        coachAddedExercises = prevCoachAdded;
        throw renderErr;
      }
      notice(`Restored ${state.sessions.length} sessions from backup.`);
    } catch {
      notice("Could not read backup file.");
    }
  }
});

function renderEquipPrompt() {
  if (!equipPromptDialog) return;
  const session = getAdaptiveSession();
  const warmSec = session.blocks?.[0]?.seconds || 330;
  const mainEx = session.blocks?.[1]?.exercises || [];
  const seen = new Set();
  const weightedPreview = mainEx.filter((ex) => {
    if (seen.has(ex.id)) return false;
    seen.add(ex.id);
    return Boolean(ex.loadDisplay || ex.loadRecipe || (ex.gear && ex.gear !== "Bodyweight" && ex.gear !== "Clear wall"));
  });
  const activeGear = getEffectiveSessionGear();
  const isBw = sessionGearMode === "bodyweight" || !activeGear.length;

  equipPromptDialog.innerHTML = `<div class="equip-prompt-body">
    <div class="viewer-head">
      <div>
        <span class="micro">Pre-session check</span>
        <h2 id="equip-prompt-title" tabindex="-1">Main block equipment for today?</h2>
      </div>
      <button type="button" class="square" data-action="close-equip-prompt" aria-label="Close">${icon("close", 16)}</button>
    </div>

    <div class="equip-mode-grid" role="group" aria-label="Main block mode">
      <button type="button" class="equip-mode-card ${isBw ? "on" : ""}" data-prompt-mode="bodyweight" aria-pressed="${isBw}">
        <strong>Bodyweight only</strong>
        <span>No weights or pulley in the main block</span>
      </button>
      <button type="button" class="equip-mode-card ${!isBw ? "on" : ""}" data-prompt-mode="equipment" aria-pressed="${!isBw}">
        <strong>Use equipment</strong>
        <span>1–2 weighted slots matched to your effort</span>
      </button>
    </div>

    <div class="equip-prompt-section">
      <span class="micro">Select today’s gear</span>
      <div class="hardware-pills" role="group" aria-label="Equipment for today">
        ${equipment
          .map((eq) => {
            const on = !isBw && activeGear.includes(eq.id);
            return `<button type="button" class="hw-pill subtle ${on ? "on" : ""}" aria-pressed="${on}" data-prompt-gear="${eq.id}">${escapeHtml(eq.name)}</button>`;
          })
          .join("")}
      </div>
    </div>

    ${
      !(sessionPlanId === "climb" && sessionClimbFocus === "fingers")
        ? `<div class="equip-prompt-section">
            <span class="micro">Expected effort (scales weights &amp; reps)</span>
            <div class="hardware-pills" role="group" aria-label="Expected effort">
              ${effortLevels
                .map(
                  (lv) =>
                    `<button type="button" class="hw-pill ${sessionEffort === lv.id ? "on" : ""}" aria-pressed="${sessionEffort === lv.id}" data-prompt-effort="${lv.id}">${lv.name}</button>`,
                )
                .join("")}
            </div>
          </div>`
        : ""
    }

    <div class="equip-prompt-section">
      <span class="micro">Blocks to include</span>
      ${renderBlockSelectorStrip(true)}
    </div>

    <div class="equip-preview-box">
      <div class="equip-preview-row">
        <span class="micro">Active warm-up</span>
        <strong>${fmtDuration(warmSec)} · ${session.blocks?.[0]?.exercises?.length || 6} dynamic drills</strong>
      </div>
      <div class="equip-preview-row">
        <span class="micro">Main block preview</span>
        ${
          weightedPreview.length
            ? `<ul class="equip-preview-list">${weightedPreview
                .map(
                  (ex) =>
                    `<li><b>${escapeHtml(ex.name)}</b> <span>${escapeHtml(ex.loadDisplay || ex.loadRecipe || ex.gear)} · ${escapeHtml(ex.targetReps != null ? `${ex.targetReps} reps` : ex.dose.split(".")[0])}</span></li>`,
                )
                .join("")}</ul>`
            : `<strong>Pure bodyweight main block</strong>`
        }
      </div>
    </div>

    <div class="dialog-actions" style="margin-top:14px;">
      <button type="button" class="neutral" data-action="close-equip-prompt">Cancel</button>
      <button type="button" class="primary accent-cta" data-action="confirm-start">${icon("play", 14)} Start workout</button>
    </div>
  </div>`;
}

function openEquipPrompt() {
  if (!equipPromptDialog) {
    startLiveSession();
    return;
  }
  renderEquipPrompt();
  equipPromptDialog.showModal();
  equipPromptDialog.querySelector('[data-action="confirm-start"]')?.focus({ preventScroll: true });
}

equipPromptDialog?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button");
  if (!btn) return;
  const d = btn.dataset;
  if (d.action === "close-equip-prompt") {
    equipPromptDialog.close();
  } else if (d.action === "confirm-start") {
    equipPromptDialog.close();
    startLiveSession();
  } else if (d.promptMode === "bodyweight") {
    sessionGearMode = "bodyweight";
    coachStationOverrides = {};
    coachAddedExercises = [];
    persistState();
    render();
    renderEquipPrompt();
  } else if (d.promptMode === "equipment") {
    sessionGearMode = "equipment";
    coachStationOverrides = {};
    coachAddedExercises = [];
    if (!sessionEquipment.length && state.profile.equipment.length) {
      sessionEquipment = [...state.profile.equipment];
    }
    persistState();
    render();
    renderEquipPrompt();
  } else if (d.promptGear) {
    coachStationOverrides = {};
    coachAddedExercises = [];
    const wasBw = sessionGearMode === "bodyweight";
    sessionGearMode = "equipment";
    if (wasBw) {
      if (!sessionEquipment.includes(d.promptGear)) {
        sessionEquipment = [...sessionEquipment, d.promptGear];
      }
    } else if (sessionEquipment.includes(d.promptGear)) {
      sessionEquipment = sessionEquipment.filter((x) => x !== d.promptGear);
      if (!sessionEquipment.length) sessionGearMode = "bodyweight";
    } else {
      sessionEquipment = [...sessionEquipment, d.promptGear];
    }
    persistState();
    render();
    renderEquipPrompt();
  } else if (d.promptEffort) {
    setEffortAndSyncScale(d.promptEffort);
    persistState();
    render();
    renderEquipPrompt();
  } else if (d.toggleBlock !== undefined) {
    const bIdx = Number(d.toggleBlock);
    if (bIdx >= 0 && bIdx <= 2) {
      const next = [...includedBlocks];
      next[bIdx] = !next[bIdx];
      if (!next.some(Boolean)) {
        notice("Keep at least one block active.");
      } else {
        includedBlocks = next;
        activeStationIdx = -1;
        persistState();
        render();
        renderEquipPrompt();
      }
    }
  } else if (d.blockPreset === "warmup-only") {
    includedBlocks = [true, false, false];
    activeStationIdx = -1;
    persistState();
    render();
    renderEquipPrompt();
  } else if (d.blockPreset === "full") {
    includedBlocks = [true, true, true];
    activeStationIdx = -1;
    persistState();
    render();
    renderEquipPrompt();
  }
});

main.addEventListener("submit", (ev) => {
  if (ev.target.id === "program-profile-form") {
    ev.preventDefault();
    saveProfileFromForm(ev.target);
    render();
  }
});

let coachSettingsDraft = null;
let coachKeyVisible = false;
let coachTestStatus = null;

let cloudAuthNotice = null;
let cloudCallbackMode = null;
let cloudInviteToken = "";
let cloudCaps = { available: false, disableSignup: true, providers: [] };

let mcpTokens = [];
let mcpEndpoints = null;
let mcpTokensLoaded = false;
let mcpTokensLoading = false;
let mcpTokensError = null;
let mcpCreatedToken = null;
let mcpCopyNotice = null;
let mcpRevokingId = null;

function resetMcpTokenModalState() {
  mcpTokens = [];
  mcpEndpoints = null;
  mcpTokensLoaded = false;
  mcpTokensLoading = false;
  mcpTokensError = null;
  mcpCreatedToken = null;
  mcpCopyNotice = null;
  mcpRevokingId = null;
}

function formatMcpDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toISOString().slice(0, 10);
}

async function copyTextToClipboard(text) {
  if (!text) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back to execCommand below
  }
  try {
    if (typeof document === "undefined") return false;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return Boolean(ok);
  } catch {
    return false;
  }
}

async function loadMcpTokensIfNeeded({ force = false } = {}) {
  const st = syncBridge?.getStatus?.();
  if (!st?.user) return;
  if (!force && (mcpTokensLoaded || mcpTokensLoading)) return;
  mcpTokensLoading = true;
  mcpTokensError = null;
  if (coachSettingsDialog?.open) renderCoachSettingsModal();
  try {
    const res = await syncBridge.listMcpTokens();
    mcpTokens = Array.isArray(res?.tokens) ? res.tokens : [];
    mcpEndpoints = res?.endpoints || null;
    mcpTokensLoaded = true;
  } catch (err) {
    mcpTokensError = err?.message || "Failed to load MCP access keys.";
  } finally {
    mcpTokensLoading = false;
    if (coachSettingsDialog?.open) renderCoachSettingsModal();
  }
}

export function readFullFieldworkSyncSnapshot() {
  const adaptive = readStorage("adaptive.v2", state);
  const setup = readStorage("setup", null);
  const checkin = readStorage("checkin", checkIn);
  const safeCoachSettings = stripSecretsFromCoachSettings(readStorage("coach.settings", coachSettings));
  const history = readStorage("coach.history", coachHistory);
  const activeDraft = readStorage("activeDraft", null);
  const orchestratedPlan = adaptive?.orchestratedPlan || null;
  return {
    app: "fieldwork",
    updatedAt: Date.now(),
    adaptive: {
      ...adaptive,
      profile: {
        ...adaptive?.profile,
        difficultyScalePct: clampDifficultyScalePct(
          adaptive?.profile?.difficultyScalePct ?? setup?.difficultyScalePct ?? sessionDifficultyScalePct,
        ),
      },
      ...(orchestratedPlan ? { orchestratedPlan } : {}),
    },
    legacySessions: adaptive?.sessions || [],
    setup: setup
      ? {
          ...setup,
          difficultyScalePct: clampDifficultyScalePct(
            setup.difficultyScalePct ?? adaptive?.profile?.difficultyScalePct ?? sessionDifficultyScalePct,
          ),
        }
      : { difficultyScalePct: sessionDifficultyScalePct },
    checkin,
    coachSettings: safeCoachSettings,
    coachHistory: Array.isArray(history) ? history.slice(-60) : [],
    prefs: {
      theme,
      sound: soundEnabled,
      keepAwake: keepAwakeEnabled,
      quickstartDismissed: Boolean(readStorage("quickstartDismissed", false)),
    },
    activeDraft,
    ...(orchestratedPlan ? { orchestratedPlan } : {}),
    ...(adaptive?.runningCalendar || state.runningCalendar
      ? { runningCalendar: adaptive?.runningCalendar || state.runningCalendar }
      : {}),
  };
}

export function writeFullFieldworkSyncSnapshot(snap) {
  if (!snap || typeof snap !== "object") return;
  suppressSyncSchedule = true;
  try {
    const incomingPlan = snap.orchestratedPlan || snap.adaptive?.orchestratedPlan || null;
    if (snap.adaptive) {
      const migrated = migrateState({ adaptiveState: snap.adaptive });
      if (incomingPlan) migrated.orchestratedPlan = incomingPlan;
      if (snap.runningCalendar && !migrated.runningCalendar) {
        migrated.runningCalendar = snap.runningCalendar;
      }
      state = migrated;
      selectedWeek = resolveMesocycleCurrentWeek(migrated.mesocycle, Date.now());
      writeStorage("adaptive.v2", migrated);
      writeStorage("sessions", migrated.sessions || []);
      if (Number.isFinite(Number(migrated.profile?.difficultyScalePct))) {
        setDifficultyScalePct(migrated.profile.difficultyScalePct);
      }
    }
    if (snap.setup && typeof snap.setup === "object") {
      writeStorage("setup", snap.setup);
      sessionPlanId = snap.setup.plan === "fingers" ? "climb" : (snap.setup.plan || sessionPlanId);
      sessionClimbFocus = snap.setup.climbFocus || sessionClimbFocus;
      sessionMinutes = snap.setup.minutes || sessionMinutes;
      sessionGearMode = snap.setup.sessionGearMode || sessionGearMode;
      if (Array.isArray(snap.setup.sessionEquipment)) sessionEquipment = snap.setup.sessionEquipment;
      sessionVariant = snap.setup.sessionVariant || sessionVariant;
      if (snap.setup.difficultyScalePct != null && Number.isFinite(Number(snap.setup.difficultyScalePct))) {
        setDifficultyScalePct(snap.setup.difficultyScalePct);
      } else if (snap.setup.effort) {
        setEffortAndSyncScale(snap.setup.effort);
      }
      sessionFingerWorkout = snap.setup.fingerWorkout || sessionFingerWorkout;
    }
    if (!userPickedOrchestratedDate) {
      activeOrchestratedDate = null;
    }
    applyOrchestratedTodayIfAvailable();
    if (snap.checkin && typeof snap.checkin === "object") {
      checkIn = snap.checkin;
      writeStorage("checkin", checkIn);
    }
    if (snap.coachSettings && typeof snap.coachSettings === "object") {
      const merged = normalizeCoachSettings({
        ...snap.coachSettings,
        deepseekApiKey: readLocalSecretKey(DEEPSEEK_KEY_STORAGE),
        geminiApiKey: readLocalSecretKey(GEMINI_KEY_STORAGE),
      });
      coachSettings = merged;
      writeStorage("coach.settings", stripSecretsFromCoachSettings(merged));
    }
    if (Array.isArray(snap.coachHistory)) {
      coachHistory = snap.coachHistory.slice(-16);
      writeStorage("coach.history", coachHistory);
    }
    if (snap.prefs && typeof snap.prefs === "object") {
      if (snap.prefs.theme === "dark" || snap.prefs.theme === "light") {
        applyTheme(snap.prefs.theme, { persist: true });
      }
      if (typeof snap.prefs.sound === "boolean") {
        soundEnabled = snap.prefs.sound;
        writeStorage("sound", soundEnabled);
      }
      if (typeof snap.prefs.keepAwake === "boolean") {
        keepAwakeEnabled = snap.prefs.keepAwake;
        writeStorage("keepAwake", keepAwakeEnabled);
      }
      if (typeof snap.prefs.quickstartDismissed === "boolean") {
        writeStorage("quickstartDismissed", snap.prefs.quickstartDismissed);
      }
    }
    if (snap.activeDraft) {
      writeStorage("activeDraft", snap.activeDraft);
    }
  } finally {
    suppressSyncSchedule = false;
  }
}

export function mergeFieldworkLocalAndRemote(local, remote) {
  if (!remote || typeof remote !== "object") return local;
  if (!local || typeof local !== "object") return remote;

  const byId = new Map();
  for (const s of [...(remote.adaptive?.sessions || []), ...(local.adaptive?.sessions || [])]) {
    if (!s || typeof s !== "object") continue;
    const key = String(s.id || `${s.date || 0}|${s.plan || ""}|${s.seconds || 0}`);
    const prev = byId.get(key);
    if (!prev || Number(s.date || 0) >= Number(prev.date || 0)) byId.set(key, s);
  }
  const mergedSessions = [...byId.values()].sort((a, b) => Number(a.date || 0) - Number(b.date || 0));

  const ciMap = new Map();
  for (const c of [...(remote.adaptive?.checkIns || []), ...(local.adaptive?.checkIns || [])]) {
    if (!c || typeof c !== "object") continue;
    const key = String(c.id || (c.date ? new Date(Number(c.date)).toISOString().slice(0, 10) : JSON.stringify(c)));
    const prev = ciMap.get(key);
    if (!prev || Number(c.date || 0) >= Number(prev.date || 0)) ciMap.set(key, c);
  }

  const prs = { ...(remote.adaptive?.prs || {}) };
  for (const [k, v] of Object.entries(local.adaptive?.prs || {})) {
    const p = prs[k];
    const pBest = Number(p?.bestLoadKg ?? p?.bestReps ?? p?.bestSec ?? 0);
    const vBest = Number(v?.bestLoadKg ?? v?.bestReps ?? v?.bestSec ?? 0);
    if (!p || vBest > pBest || (vBest === pBest && Number(v?.date || 0) >= Number(p?.date || 0))) prs[k] = v;
  }

  const exerciseState = { ...(remote.adaptive?.exerciseState || {}) };
  for (const [k, v] of Object.entries(local.adaptive?.exerciseState || {})) {
    const vTs = Math.max(Number(v?.lastDate || 0), Number(v?.updatedAt || 0));
    const curTs = Math.max(Number(exerciseState[k]?.lastDate || 0), Number(exerciseState[k]?.updatedAt || 0));
    if (!exerciseState[k] || vTs >= curTs) {
      exerciseState[k] = v;
    }
  }

  const msgMap = new Map();
  for (const m of [...(remote.coachHistory || []), ...(local.coachHistory || [])]) {
    if (!m || typeof m.content !== "string") continue;
    const key = m.id ? String(m.id) : `${m.ts || 0}|${m.role || "user"}|${m.content.slice(0, 48)}`;
    if (!msgMap.has(key)) msgMap.set(key, m);
  }

  const useLocalMeta = Number(local.updatedAt || 0) >= Number(remote.updatedAt || 0);
  const base = useLocalMeta ? local : remote;

  const localPlan = local.orchestratedPlan || local.adaptive?.orchestratedPlan || null;
  const remotePlan = remote.orchestratedPlan || remote.adaptive?.orchestratedPlan || null;
  const parsePlanTs = (p) => {
    if (!p || typeof p !== "object") return -Infinity;
    const ms = Date.parse(p.updatedAt || p.syncedAt || "");
    return Number.isFinite(ms) ? ms : 0;
  };
  let mergedOrchestratedPlan = null;
  if (localPlan && remotePlan) {
    mergedOrchestratedPlan = parsePlanTs(localPlan) >= parsePlanTs(remotePlan) ? localPlan : remotePlan;
  } else {
    mergedOrchestratedPlan = localPlan || remotePlan || null;
  }

  const parseSchedTs = (e) => {
    if (!e || typeof e !== "object") return -Infinity;
    const raw = e.updatedAt || e.cancelledAt || e.syncedAt || e.decidedAt || "";
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : 0;
  };
  const isTombstone = (e) => Boolean(e && (e.status === "cancelled" || e.isRest === true));
  const mergedSchedule = { ...(remote.adaptive?.orchestratedSchedule || {}) };
  for (const [dk, entry] of Object.entries(local.adaptive?.orchestratedSchedule || {})) {
    const prev = mergedSchedule[dk];
    if (!prev) {
      mergedSchedule[dk] = entry;
      continue;
    }
    const entryTs = parseSchedTs(entry);
    const prevTs = parseSchedTs(prev);
    if (entryTs > prevTs) {
      mergedSchedule[dk] = entry;
    } else if (entryTs === prevTs) {
      mergedSchedule[dk] = isTombstone(prev) && !isTombstone(entry) ? prev : entry;
    }
  }

  const deletedMemSet = new Set([
    ...(Array.isArray(remote.adaptive?.deletedMemoryIds) ? remote.adaptive.deletedMemoryIds : []),
    ...(Array.isArray(local.adaptive?.deletedMemoryIds) ? local.adaptive.deletedMemoryIds : []),
  ]);
  const memMap = new Map();
  for (const m of [...(remote.adaptive?.coachMemories || []), ...(local.adaptive?.coachMemories || [])]) {
    if (!m || !m.id || deletedMemSet.has(m.id)) continue;
    const prev = memMap.get(m.id);
    if (!prev || String(m.updatedAt || "") >= String(prev.updatedAt || "")) {
      memMap.set(m.id, m);
    }
  }

  const localRunCal = local.runningCalendar || local.adaptive?.runningCalendar || null;
  const remoteRunCal = remote.runningCalendar || remote.adaptive?.runningCalendar || null;
  const mergedRunningCalendar =
    localRunCal && remoteRunCal
      ? (parsePlanTs(localRunCal) >= parsePlanTs(remoteRunCal) ? localRunCal : remoteRunCal)
      : (localRunCal || remoteRunCal || null);

  const mergedProfile = base.adaptive?.profile || local.adaptive?.profile || remote.adaptive?.profile;
  const rawMergedMesocycle = base.adaptive?.mesocycle || local.adaptive?.mesocycle || remote.adaptive?.mesocycle;
  const mergedMesocycle = rawMergedMesocycle
    ? {
        ...rawMergedMesocycle,
        currentWeek: resolveMesocycleCurrentWeek(rawMergedMesocycle, Date.now()),
      }
    : rawMergedMesocycle;
  const mergedAdaptive = {
    version: Math.max(Number(local.adaptive?.version || 2), Number(remote.adaptive?.version || 2)),
    profile: mergedProfile,
    mesocycle: mergedMesocycle,
    checkIns: [...ciMap.values()].sort((a, b) => Number(a.date || 0) - Number(b.date || 0)),
    sessions: mergedSessions,
    prs,
    exerciseState,
    orchestratedSchedule: mergedSchedule,
    coachMemories: [...memMap.values()],
    deletedMemoryIds: [...deletedMemSet],
    ...(mergedOrchestratedPlan ? { orchestratedPlan: mergedOrchestratedPlan } : {}),
    ...(mergedRunningCalendar ? { runningCalendar: mergedRunningCalendar } : {}),
  };

  return {
    ...base,
    app: "fieldwork",
    updatedAt: Math.max(Number(local.updatedAt || 0), Number(remote.updatedAt || 0), Date.now()),
    adaptive: mergedAdaptive,
    legacySessions: mergedSessions,
    coachHistory: [...msgMap.values()].slice(-60),
    ...(mergedOrchestratedPlan ? { orchestratedPlan: mergedOrchestratedPlan } : {}),
    ...(mergedRunningCalendar ? { runningCalendar: mergedRunningCalendar } : {}),
  };
}

const syncBridge = createFieldworkSyncBridge({
  readLocalState: readFullFieldworkSyncSnapshot,
  writeLocalState: writeFullFieldworkSyncSnapshot,
  hasLocalData: (snap) =>
    Boolean(snap?.adaptive?.sessions?.length || snap?.adaptive?.checkIns?.length || snap?.coachHistory?.length),
  mergeLocalAndRemote: mergeFieldworkLocalAndRemote,
  readDeepSeekKey: () => readLocalSecretKey(DEEPSEEK_KEY_STORAGE),
  writeDeepSeekKey: (key) => {
    suppressSyncSchedule = true;
    try {
      coachSettings = persistCoachSettingsAndKeys({ ...coachSettings, deepseekApiKey: key });
    } finally {
      suppressSyncSchedule = false;
    }
  },
  clearDeepSeekKey: () => {
    suppressSyncSchedule = true;
    try {
      coachSettings = persistCoachSettingsAndKeys({ ...coachSettings, deepseekApiKey: "" });
    } finally {
      suppressSyncSchedule = false;
    }
  },
  readGeminiKey: () => readLocalSecretKey(GEMINI_KEY_STORAGE),
  writeGeminiKey: (key) => {
    suppressSyncSchedule = true;
    try {
      coachSettings = persistCoachSettingsAndKeys({ ...coachSettings, geminiApiKey: key });
    } finally {
      suppressSyncSchedule = false;
    }
  },
  clearGeminiKey: () => {
    suppressSyncSchedule = true;
    try {
      coachSettings = persistCoachSettingsAndKeys({ ...coachSettings, geminiApiKey: "" });
    } finally {
      suppressSyncSchedule = false;
    }
  },
  onStatusChange: (st) => {
    if (typeof document === "undefined") return;
    if (!st?.user) {
      resetMcpTokenModalState();
    } else if (coachSettingsDialog?.open && !mcpTokensLoaded && !mcpTokensLoading) {
      void loadMcpTokensIfNeeded();
    }
    if (coachSettingsDialog?.open) renderCoachSettingsModal();
    render();
  },
  onRemoteHydrated: () => {
    render();
  },
  onCrossAppUpdated: () => {
    render();
  },
  onAuthCallback: (cb) => {
    if (cb?.type === "invite" && cb.token) {
      cloudCallbackMode = "invite";
      cloudInviteToken = cb.token;
      openCoachSettingsModal();
    } else if (cb?.type === "recovery") {
      cloudCallbackMode = "recovery";
      openCoachSettingsModal();
    }
  },
});

async function applyPeerNoteActions(actions = []) {
  if (!Array.isArray(actions) || actions.length === 0) return;
  for (const act of actions) {
    if (act?.type === "ack" && act.noteId) {
      await syncBridge?.ackPeerNote?.(act.noteId).catch(() => {});
    } else if (act?.type === "create" && act.note) {
      await syncBridge?.leavePeerNote?.(act.note).catch(() => {});
    }
  }
}

function renderCoachSettingsModal() {
  if (!coachSettingsDialog) return;
  const draft = coachSettingsDraft || normalizeCoachSettings(coachSettings);
  const hasKey = Boolean(draft.apiKey);
  const syncSt = syncBridge?.getStatus?.() || { available: false, user: null, state: "local_only" };
  const providerButtons = (cloudCaps.providers || [])
    .map(
      (p) =>
        `<button type="button" class="neutral" data-cloud-oauth="${escapeHtml(p)}">Sign in with ${escapeHtml(p[0].toUpperCase() + p.slice(1))}</button>`,
    )
    .join("");

  const host = (typeof window !== "undefined" ? window.location?.hostname : "") || "";
  const isHostedOrigin =
    host === "www.pawelpiela.com" ||
    host === "pawelpiela.com" ||
    host.endsWith(".netlify.app");

  const cloudSyncHtml = !syncSt.available
    ? isHostedOrigin
      ? `<div class="cloud-sync-box">
          <div class="cloud-sync-head">
            <b>Cloud Sync Unavailable</b>
            <span class="help">Offline or updating</span>
          </div>
          <p class="help">Could not load the Cloud Sync module yet. Check your connection or tap Retry after the site update finishes.</p>
          <div class="dialog-actions" style="justify-content:flex-start;margin-top:8px;">
            <button type="button" class="neutral" data-action="cloud-retry-init">Retry Cloud Sync</button>
          </div>
        </div>`
      : `<div class="cloud-sync-box"><span class="help">Cloud Sync requires opening Fieldwork on <a href="https://www.pawelpiela.com/strength/" style="color:var(--accent)">www.pawelpiela.com/strength/</a>${host ? ` (currently on ${escapeHtml(host)})` : ""}.</span></div>`
    : cloudCallbackMode === "invite" && cloudInviteToken
      ? `<form id="cloud-invite-form" class="cloud-sync-box" method="post" action="/strength/invite">
          <div class="cloud-sync-head">
            <b>Activate Your Invited Account</b>
            <span class="help">Shared across Fieldwork &amp; BiegaTak</span>
          </div>
          <div class="form-field" style="margin-top:8px;">
            <label for="cloud-new-pw">Choose Password</label>
            <input class="field-input" id="cloud-new-pw" name="password" type="password" autocomplete="new-password" minlength="8" placeholder="At least 8 characters" required />
          </div>
          <p id="cloud-auth-notice" class="help" style="color:var(--ink-soft);margin-top:4px;${cloudAuthNotice ? "" : "display:none;"}">${escapeHtml(cloudAuthNotice || "")}</p>
          <div class="dialog-actions" style="justify-content:flex-start;margin-top:8px;">
            <button type="submit" class="primary" data-action="cloud-accept-invite">Activate Account</button>
          </div>
        </form>`
      : cloudCallbackMode === "recovery" && syncSt.user
        ? `<form id="cloud-recovery-form" class="cloud-sync-box" method="post" action="/strength/recovery">
            <div class="cloud-sync-head">
              <b>Set New Password (${escapeHtml(syncSt.user.email || "")})</b>
            </div>
            <input type="email" name="username" autocomplete="username" value="${escapeHtml(syncSt.user.email || "")}" readonly hidden />
            <div class="form-field" style="margin-top:8px;">
              <label for="cloud-new-pw">New Password</label>
              <input class="field-input" id="cloud-new-pw" name="password" type="password" autocomplete="new-password" minlength="8" placeholder="At least 8 characters" required />
            </div>
            <p id="cloud-auth-notice" class="help" style="color:var(--ink-soft);margin-top:4px;${cloudAuthNotice ? "" : "display:none;"}">${escapeHtml(cloudAuthNotice || "")}</p>
            <div class="dialog-actions" style="justify-content:flex-start;margin-top:8px;">
              <button type="submit" class="primary" data-action="cloud-complete-recovery">Update Password</button>
            </div>
          </form>`
      : syncSt.user
      ? `<div class="cloud-sync-box">
          <div class="cloud-sync-head">
            <b>Cloud Sync: ${escapeHtml(syncSt.user.email || "Signed in")}</b>
            <span class="help">Status: ${escapeHtml(syncSt.state || "synced")}${syncSt.revision ? ` · rev ${syncSt.revision}` : ""}</span>
          </div>
          <p class="help">Your Fieldwork progress, DeepSeek API key (encrypted at rest), and BiegaTak coach coordination sync across devices.</p>
          <div class="dialog-actions" style="justify-content:flex-start;margin-top:8px;">
            <button type="button" class="neutral" data-action="cloud-sync-now">Sync Now</button>
            <button type="button" class="neutral" data-action="cloud-sign-out">Sign Out</button>
          </div>
        </div>`
      : `<form id="cloud-signin-form" class="cloud-sync-box" method="post" action="/strength/login">
          <div class="cloud-sync-head">
            <b>Cloud Sync &amp; Cross-App Coach</b>
            <span class="help">Invite-only account shared with BiegaTak</span>
          </div>
          ${providerButtons ? `<div class="dialog-actions" style="justify-content:flex-start;margin:6px 0;">${providerButtons}</div>` : ""}
          <div class="form-field" style="margin-top:8px;">
            <label for="cloud-email">Email</label>
            <input class="field-input" id="cloud-email" name="username" type="email" autocomplete="username" spellcheck="false" placeholder="athlete@example.com" required />
          </div>
          <div class="form-field">
            <label for="cloud-password">Password</label>
            <input class="field-input" id="cloud-password" name="password" type="password" autocomplete="current-password" placeholder="••••••••" required />
          </div>
          <p id="cloud-auth-notice" class="help" style="color:var(--ink-soft);margin-top:4px;${cloudAuthNotice ? "" : "display:none;"}">${escapeHtml(cloudAuthNotice || "")}</p>
          <div class="dialog-actions" style="justify-content:flex-start;margin-top:8px;">
            <button type="submit" class="primary" data-action="cloud-sign-in">Sign In</button>
            <button type="button" class="neutral" data-action="cloud-forgot-pw">Reset Password</button>
          </div>
        </form>`;

  const showMcpKeys = Boolean(
    syncSt.available &&
      syncSt.user &&
      !(cloudCallbackMode === "invite" && cloudInviteToken) &&
      cloudCallbackMode !== "recovery",
  );
  const activeMcpTokens = mcpTokens.filter((k) => k && !k.revokedAt);
  const mcpKeysHtml = showMcpKeys
    ? `<div class="cloud-sync-box mcp-keys-box">
        <div class="cloud-sync-head">
          <b>MCP Access Keys</b>
          <a href="/#mcp-keys" target="_blank" rel="noopener noreferrer" class="help" style="color:var(--accent);">Manage on PAWEL-DOS</a>
        </div>
        <p class="help">Create bearer keys to connect external AI assistants to your Fieldwork &amp; PAWEL-DOS MCP server.</p>
        <form id="mcp-token-create-form" class="mcp-token-create-form">
          <input
            class="field-input"
            id="mcp-token-label"
            name="label"
            type="text"
            maxlength="64"
            placeholder="Key label (e.g. Claude Desktop)"
            required
          />
          <select class="field-input" id="mcp-token-expiry" name="expiresInDays" aria-label="Key expiration">
            <option value="">Never expires</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="365">365 days</option>
          </select>
          <button type="submit" class="primary" data-action="mcp-create-token">Create MCP Key</button>
        </form>
        ${
          mcpCreatedToken?.token
            ? `<div class="mcp-token-reveal" role="status">
                <div class="cloud-sync-head" style="margin-bottom:4px;">
                  <b>New Key Created${mcpCreatedToken.label ? `: ${escapeHtml(mcpCreatedToken.label)}` : ""}</b>
                  <span class="help">Shown once</span>
                </div>
                <p class="help" style="margin:0 0 6px;">Copy this token now — it will not be shown again.</p>
                <code class="mcp-token-value">${escapeHtml(mcpCreatedToken.token)}</code>
                <div class="dialog-actions" style="justify-content:flex-start;margin-top:8px;">
                  <button type="button" class="neutral" data-action="mcp-copy-token">Copy Token</button>
                  <button type="button" class="neutral" data-action="mcp-copy-json">Copy MCP JSON</button>
                </div>
                ${mcpCopyNotice ? `<p class="help" style="color:var(--mint-ink);margin:6px 0 0;">${escapeHtml(mcpCopyNotice)}</p>` : ""}
              </div>`
            : ""
        }
        ${mcpTokensError ? `<p class="help" style="color:var(--danger, #e11d48);margin-top:6px;">${escapeHtml(mcpTokensError)}</p>` : ""}
        ${
          mcpTokensLoading && !mcpTokensLoaded
            ? `<p class="help" style="margin-top:8px;">Loading MCP keys…</p>`
            : activeMcpTokens.length > 0
              ? `<ul class="mcp-token-list">
                  ${activeMcpTokens
                    .map((k) => {
                      const prefix = k.tokenPrefix ? `${k.tokenPrefix}...` : "mcp_...";
                      const lastUsed = k.lastUsedAt ? `Last used ${formatMcpDate(k.lastUsedAt)}` : "Never used";
                      const expires = k.expiresAt ? `Expires ${formatMcpDate(k.expiresAt)}` : "Never expires";
                      const isRevoking = mcpRevokingId && mcpRevokingId === k.id;
                      return `<li class="mcp-token-item">
                        <div class="mcp-token-meta">
                          <b>${escapeHtml(k.label || "Untitled key")}</b>
                          <span class="help"><code>${escapeHtml(prefix)}</code> · ${escapeHtml(lastUsed)} · ${escapeHtml(expires)}</span>
                        </div>
                        <button type="button" class="neutral" data-action="mcp-revoke-token" data-token-id="${escapeHtml(k.id || "")}" ${isRevoking ? "disabled" : ""}>${isRevoking ? "Revoking…" : "Revoke"}</button>
                      </li>`;
                    })
                    .join("")}
                </ul>`
              : mcpTokensLoaded
                ? `<p class="help" style="margin-top:8px;">No active MCP keys yet.</p>`
                : ""
        }
      </div>`
    : "";

  coachSettingsDialog.innerHTML = `
    <div class="viewer-body">
      ${dialogHead("AI Coach & Cloud Sync", "coach-settings-close")}
      ${cloudSyncHtml}
      ${mcpKeysHtml}
      <h2 id="coach-settings-title" tabindex="-1">Connect AI Coach</h2>
      <p class="help">Your Gemini and DeepSeek API keys sync encrypted when signed in, or stay in local browser storage when offline. Without a key, Local Coach still works offline.</p>

      <div class="form-field">
        <label>AI Provider</label>
        <div class="pill-group" role="radiogroup" aria-label="AI provider selection">
          <button type="button" class="hw-pill ${draft.provider === "gemini" ? "on" : ""}" data-select-provider="gemini" aria-pressed="${draft.provider === "gemini"}">Gemini</button>
          <button type="button" class="hw-pill ${draft.provider === "deepseek" ? "on" : ""}" data-select-provider="deepseek" aria-pressed="${draft.provider === "deepseek"}">DeepSeek</button>
        </div>
      </div>

      <div class="form-field">
        <label for="coach-gemini-key">Gemini API Key</label>
        <div class="key-input-row">
          <input
            class="field-input"
            id="coach-gemini-key"
            type="${coachKeyVisible ? "text" : "password"}"
            placeholder="AIza..."
            value="${escapeHtml(draft.geminiApiKey || "")}"
            autocomplete="off"
            data-1p-ignore="true"
            data-lpignore="true"
          />
          <button type="button" class="neutral" data-action="toggle-key-vis">${coachKeyVisible ? "Hide" : "Show"}</button>
          ${draft.geminiApiKey ? `<button type="button" class="neutral" data-action="clear-gemini-key">Clear</button>` : ""}
        </div>
      </div>

      <div class="form-field">
        <label for="coach-api-key">DeepSeek API Key</label>
        <div class="key-input-row">
          <input
            class="field-input"
            id="coach-api-key"
            type="${coachKeyVisible ? "text" : "password"}"
            placeholder="sk-..."
            value="${escapeHtml(draft.deepseekApiKey || "")}"
            autocomplete="off"
            data-1p-ignore="true"
            data-lpignore="true"
          />
          <button type="button" class="neutral" data-action="toggle-key-vis">${coachKeyVisible ? "Hide" : "Show"}</button>
          ${draft.deepseekApiKey ? `<button type="button" class="neutral" data-action="clear-coach-key">Clear</button>` : ""}
        </div>
      </div>

      <div class="form-field">
        <label>${draft.provider === "gemini" ? "Gemini Model" : "DeepSeek Model"}</label>
        <div class="model-grid" role="radiogroup" aria-label="AI model selection">
          ${(draft.provider === "gemini" ? GEMINI_MODELS : DEEPSEEK_MODELS)
            .map(
              (m) => `
            <button type="button" class="model-card ${draft.model === m.id ? "on" : ""}" data-select-model="${m.id}" aria-pressed="${draft.model === m.id}">
              <b>${escapeHtml(m.label)}</b>
              <span>${escapeHtml(m.note)}</span>
            </button>`,
            )
            .join("")}
          <button type="button" class="model-card ${draft.model === "custom" ? "on" : ""}" data-select-model="custom" aria-pressed="${draft.model === "custom"}">
            <b>Custom Model ID</b>
            <span>Any ${draft.provider === "gemini" ? "Gemini" : "OpenAI-compatible DeepSeek"} model</span>
          </button>
        </div>
      </div>

      ${
        draft.model === "custom"
          ? `<div class="form-field">
              <label for="coach-custom-model">Custom Model ID</label>
              <input class="field-input" id="coach-custom-model" type="text" placeholder="${draft.provider === "gemini" ? "e.g. gemini-2.5-pro" : "e.g. deepseek-v4-pro"}" value="${escapeHtml(draft.customModel)}" />
            </div>`
          : ""
      }

      <details class="coach-trace">
        <summary>Advanced endpoint settings</summary>
        <div class="form-field" style="margin-top:8px;">
          <label for="coach-base-url">API Base URL</label>
          <input class="field-input" id="coach-base-url" type="url" value="${escapeHtml(draft.baseUrl || (draft.provider === "gemini" ? DEFAULT_GEMINI_BASE_URL : DEFAULT_BASE_URL))}" />
        </div>
      </details>

      ${
        coachTestStatus
          ? `<div class="autoreg-alert" data-status="${coachTestStatus.ok ? "ready" : "stop_pain"}" role="status">
              <div>
                <b>${coachTestStatus.ok ? "Connected" : "Connection check"}</b>
                <div class="help" style="color:var(--ink-soft);">${escapeHtml(coachTestStatus.message)}</div>
              </div>
            </div>`
          : ""
      }

      <div class="dialog-actions">
        <button type="button" class="neutral" data-action="test-coach-conn">${icon("activity", 14)} Test Connection</button>
        <button type="button" class="primary" data-action="save-coach-settings">${icon("check", 14)} Save Settings</button>
      </div>
    </div>`;
}

function openCoachSettingsModal() {
  if (!coachSettingsDialog) return;
  coachSettingsDraft = { ...normalizeCoachSettings(coachSettings) };
  coachKeyVisible = false;
  coachTestStatus = null;
  cloudAuthNotice = null;
  resetMcpTokenModalState();
  renderCoachSettingsModal();
  if (syncBridge.getStatus().user) {
    void loadMcpTokensIfNeeded();
  }
  const ensureSyncReady = !syncBridge.getStatus().available
    ? syncBridge.retryInit().then(() => syncBridge.getCapabilities())
    : syncBridge.getCapabilities();
  void ensureSyncReady.then((caps) => {
    cloudCaps = caps;
    if (coachSettingsDialog.open) {
      if (syncBridge.getStatus().user) {
        void loadMcpTokensIfNeeded();
      }
      renderCoachSettingsModal();
    }
  });
  if (!coachSettingsDialog.open) coachSettingsDialog.showModal();
  coachSettingsDialog.querySelector("#coach-settings-title")?.focus({ preventScroll: true });
}

function syncDraftFromModalInputs() {
  if (!coachSettingsDraft || !coachSettingsDialog) return;
  const dsKeyEl = $("#coach-api-key", coachSettingsDialog);
  const gmKeyEl = $("#coach-gemini-key", coachSettingsDialog);
  const customEl = $("#coach-custom-model", coachSettingsDialog);
  const urlEl = $("#coach-base-url", coachSettingsDialog);
  if (dsKeyEl) coachSettingsDraft.deepseekApiKey = dsKeyEl.value.trim();
  if (gmKeyEl) coachSettingsDraft.geminiApiKey = gmKeyEl.value.trim();
  coachSettingsDraft.apiKey =
    coachSettingsDraft.provider === "gemini"
      ? coachSettingsDraft.geminiApiKey || ""
      : coachSettingsDraft.deepseekApiKey || "";
  if (customEl) coachSettingsDraft.customModel = customEl.value.trim();
  if (urlEl) {
    coachSettingsDraft.baseUrl =
      urlEl.value.trim() ||
      (coachSettingsDraft.provider === "gemini" ? DEFAULT_GEMINI_BASE_URL : DEFAULT_BASE_URL);
  }
}

coachSettingsDialog?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button");
  if (!btn) return;
  const action = btn.dataset.action;
  syncDraftFromModalInputs();

  if (action === "coach-settings-close") {
    coachSettingsDialog.close();
  } else if (action === "cloud-retry-init") {
    void syncBridge
      .retryInit()
      .then(() => syncBridge.getCapabilities())
      .then((caps) => {
        cloudCaps = caps;
        if (coachSettingsDialog.open) renderCoachSettingsModal();
      });
  } else if (btn.dataset.cloudOauth) {
    syncBridge.oauthLogin(btn.dataset.cloudOauth);
  } else if (action === "cloud-forgot-pw") {
    const email = $("#cloud-email", coachSettingsDialog)?.value?.trim() || "";
    if (!email) {
      cloudAuthNotice = "Enter your email first to send a recovery link.";
      renderCoachSettingsModal();
      return;
    }
    syncBridge
      .requestPasswordRecovery(email)
      .then(() => {
        cloudAuthNotice = "Recovery email sent if that account exists.";
        renderCoachSettingsModal();
      })
      .catch((err) => {
        cloudAuthNotice = err?.message || "Could not send recovery email.";
        renderCoachSettingsModal();
      });
  } else if (action === "cloud-sync-now") {
    void syncBridge.syncNow().then(() => {
      renderCoachSettingsModal();
      notice("Cloud sync complete.");
    });
  } else if (action === "cloud-sign-out") {
    void syncBridge.signOut({ clearLocalSecrets: true }).then(() => {
      resetMcpTokenModalState();
      coachSettingsDraft = { ...normalizeCoachSettings(coachSettings) };
      renderCoachSettingsModal();
      render();
      notice("Signed out and cleared local API key.");
    });
  } else if (action === "mcp-copy-token") {
    if (!mcpCreatedToken?.token) return;
    void copyTextToClipboard(mcpCreatedToken.token).then((ok) => {
      mcpCopyNotice = ok ? "Token copied to clipboard." : "Copy failed — select and copy manually.";
      if (coachSettingsDialog.open) renderCoachSettingsModal();
    });
  } else if (action === "mcp-copy-json") {
    if (!mcpCreatedToken?.token) return;
    const mcpUrl =
      mcpEndpoints?.proxy ||
      mcpEndpoints?.direct ||
      (typeof window !== "undefined" && window.location?.origin
        ? `${window.location.origin}/mcp`
        : "https://www.pawelpiela.com/mcp");
    const jsonPayload = JSON.stringify(
      {
        mcpServers: {
          "pawel-dos": {
            url: mcpUrl,
            headers: {
              Authorization: `Bearer ${mcpCreatedToken.token}`,
            },
          },
        },
      },
      null,
      2,
    );
    void copyTextToClipboard(jsonPayload).then((ok) => {
      mcpCopyNotice = ok ? "MCP JSON copied to clipboard." : "Copy failed — select and copy manually.";
      if (coachSettingsDialog.open) renderCoachSettingsModal();
    });
  } else if (action === "mcp-revoke-token") {
    const tokenId = btn.dataset.tokenId || "";
    if (!tokenId || mcpRevokingId) return;
    mcpRevokingId = tokenId;
    mcpTokensError = null;
    renderCoachSettingsModal();
    void syncBridge
      .revokeMcpToken(tokenId)
      .then(() => {
        mcpTokens = mcpTokens.filter((k) => k?.id !== tokenId);
        if (mcpCreatedToken?.key?.id === tokenId) {
          mcpCreatedToken = null;
          mcpCopyNotice = null;
        }
        notice("MCP key revoked.");
      })
      .catch((err) => {
        mcpTokensError = err?.message || "Failed to revoke MCP access key.";
      })
      .finally(() => {
        mcpRevokingId = null;
        if (coachSettingsDialog.open) renderCoachSettingsModal();
      });
  } else if (action === "toggle-key-vis") {
    coachKeyVisible = !coachKeyVisible;
    renderCoachSettingsModal();
  } else if (action === "clear-coach-key") {
    coachSettingsDraft.deepseekApiKey = "";
    if (coachSettingsDraft.provider === "deepseek") coachSettingsDraft.apiKey = "";
    coachTestStatus = null;
    renderCoachSettingsModal();
  } else if (action === "clear-gemini-key") {
    coachSettingsDraft.geminiApiKey = "";
    if (coachSettingsDraft.provider === "gemini") coachSettingsDraft.apiKey = "";
    coachTestStatus = null;
    renderCoachSettingsModal();
  } else if (btn.dataset.selectProvider) {
    const nextProvider = btn.dataset.selectProvider === "gemini" ? "gemini" : "deepseek";
    coachSettingsDraft = normalizeCoachSettings({
      ...coachSettingsDraft,
      provider: nextProvider,
      baseUrl: nextProvider === "gemini" ? DEFAULT_GEMINI_BASE_URL : DEFAULT_BASE_URL,
    });
    coachTestStatus = null;
    renderCoachSettingsModal();
  } else if (btn.dataset.selectModel) {
    coachSettingsDraft.model = btn.dataset.selectModel;
    renderCoachSettingsModal();
  } else if (action === "test-coach-conn") {
    coachTestStatus = { ok: true, message: "Testing connection..." };
    renderCoachSettingsModal();
    testDeepSeekConnection(coachSettingsDraft).then((res) => {
      coachTestStatus = res.ok
        ? { ok: true, message: `Verified ${res.model} in ${res.latencyMs} ms.` }
        : { ok: false, message: res.error || "Connection failed." };
      renderCoachSettingsModal();
    });
  } else if (action === "save-coach-settings") {
    coachSettings = persistCoachSettingsAndKeys(coachSettingsDraft);
    void syncBridge
      .pushProviderKeys?.({
        deepseekApiKey: coachSettings.deepseekApiKey,
        geminiApiKey: coachSettings.geminiApiKey,
      })
      .catch(() => {});
    coachSettingsDialog.close();
    render();
    notice(
      coachSettings.apiKey
        ? `AI Coach connected (${getModelDisplayLabel(coachSettings)}).`
        : "Using Local Coach.",
    );
  }
});

coachSettingsDialog?.addEventListener("close", () => {
  resetMcpTokenModalState();
});

coachSettingsDialog?.addEventListener("submit", async (ev) => {
  const form = ev.target?.closest?.("form");
  if (!form) return;
  const formId = form.id;
  if (
    formId !== "cloud-signin-form" &&
    formId !== "cloud-invite-form" &&
    formId !== "cloud-recovery-form" &&
    formId !== "mcp-token-create-form"
  ) {
    return;
  }
  ev.preventDefault();
  syncDraftFromModalInputs();

  if (formId === "mcp-token-create-form") {
    const label = $("#mcp-token-label", form)?.value?.trim() || "";
    const expiryVal = $("#mcp-token-expiry", form)?.value || "";
    const expiresInDays = expiryVal ? Number(expiryVal) : null;
    if (!label) {
      mcpTokensError = "Enter a label for the MCP key.";
      renderCoachSettingsModal();
      return;
    }
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    mcpTokensError = null;
    mcpCopyNotice = null;
    try {
      const res = await syncBridge.createMcpToken({ label, expiresInDays });
      mcpCreatedToken = {
        token: res?.token || "",
        key: res?.key || null,
        label: res?.key?.label || label,
      };
      if (res?.key) {
        mcpTokens = [res.key, ...mcpTokens.filter((k) => k?.id !== res.key.id)];
        mcpTokensLoaded = true;
      }
      renderCoachSettingsModal();
      void loadMcpTokensIfNeeded({ force: true });
    } catch (err) {
      mcpTokensError = err?.message || "Failed to create MCP access key.";
      renderCoachSettingsModal();
    } finally {
      if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
    }
    return;
  }

  const noticeEl = $("#cloud-auth-notice", form);
  const submitBtn = form.querySelector('button[type="submit"]');
  const setInlineNotice = (msg) => {
    cloudAuthNotice = msg || null;
    if (noticeEl) {
      noticeEl.textContent = msg || "";
      noticeEl.style.display = msg ? "" : "none";
    }
  };
  if (submitBtn) submitBtn.disabled = true;

  try {
    if (formId === "cloud-signin-form") {
      const email = $("#cloud-email", form)?.value?.trim() || "";
      const password = $("#cloud-password", form)?.value || "";
      setInlineNotice("Signing in...");
      const user = await syncBridge.login(email, password);
      const resolvedEmail = user?.email || email;
      if (resolvedEmail && password) {
        await syncBridge.storePasswordCredential({
          id: resolvedEmail,
          password,
          name: user?.name || resolvedEmail,
        });
      }
      cloudAuthNotice = null;
      renderCoachSettingsModal();
      void loadMcpTokensIfNeeded({ force: true });
      render();
      notice("Signed in & synced.");
    } else if (formId === "cloud-invite-form") {
      const pw = $("#cloud-new-pw", form)?.value || "";
      setInlineNotice("Activating account...");
      const user = await syncBridge.acceptInvite(cloudInviteToken, pw);
      const resolvedEmail = user?.email || "";
      if (resolvedEmail && pw) {
        await syncBridge.storePasswordCredential({
          id: resolvedEmail,
          password: pw,
          name: user?.name || resolvedEmail,
        });
      }
      cloudCallbackMode = null;
      cloudInviteToken = "";
      cloudAuthNotice = null;
      renderCoachSettingsModal();
      void loadMcpTokensIfNeeded({ force: true });
      render();
      notice("Account activated & synced.");
    } else if (formId === "cloud-recovery-form") {
      const pw = $("#cloud-new-pw", form)?.value || "";
      const resolvedEmail = form.querySelector('input[name="username"]')?.value?.trim() || syncBridge.getStatus()?.user?.email || "";
      setInlineNotice("Updating password...");
      await syncBridge.completeRecoveryPassword(pw);
      if (resolvedEmail && pw) {
        await syncBridge.storePasswordCredential({
          id: resolvedEmail,
          password: pw,
          name: syncBridge.getStatus()?.user?.name || resolvedEmail,
        });
      }
      cloudCallbackMode = null;
      cloudAuthNotice = null;
      renderCoachSettingsModal();
      notice("Password updated.");
    }
  } catch (err) {
    setInlineNotice(err?.message || (formId === "cloud-signin-form" ? "Sign in failed." : "Auth update failed."));
    if (submitBtn) submitBtn.disabled = false;
  }
});

window.addEventListener("beforeunload", (e) => {
  if (activePlayer && activePlayer.mode !== "summary") {
    e.preventDefault();
    e.returnValue = "";
  }
});

window.addEventListener("hashchange", () => {
  if (activePlayer && activePlayer.mode !== "summary") {
    requestPlayerClose();
    return;
  }
  if (viewerDialog.open) viewerDialog.close();
  if (cmdkDialog?.open) cmdkDialog.close();
  if (equipPromptDialog?.open) equipPromptDialog.close();
  if (coachSettingsDialog?.open) coachSettingsDialog.close();
  navigateRender();
  scrollTo(0, 0);
});

window.addEventListener("storage", (ev) => {
  if (ev.key === "fieldwork.adaptive.v2") {
    const raw = readStorage("adaptive.v2", null);
    if (raw && typeof raw === "object") {
      state = migrateState({ adaptiveState: raw });
      if (!userPickedOrchestratedDate) {
      activeOrchestratedDate = null;
    }
    applyOrchestratedTodayIfAvailable();
      render();
    }
  }
});

if (!readStorage("activeDraft", null)) {
  applyOrchestratedTodayIfAvailable();
}
render();
void syncBridge.init();
void refreshFieldworkAppMeta().then((nextMeta) => {
  if (
    nextMeta &&
    (nextMeta.version !== activeFieldworkMeta.version ||
      nextMeta.gitUpdatedAt !== activeFieldworkMeta.gitUpdatedAt)
  ) {
    activeFieldworkMeta = nextMeta;
    const metaEl = document.querySelector?.('[data-testid="app-version-meta"]');
    if (metaEl) metaEl.textContent = formatFieldworkVersionLabel(activeFieldworkMeta);
  }
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

export { PREP_SECONDS, buildIntervalQueue, getIntervalHudState };

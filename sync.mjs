/**
 * Fieldwork Cloud Auth, State Sync & Cross-App Coach Bridge.
 * Dynamically imports /shared/auth-sync-sdk.mjs when hosted on www.pawelpiela.com.
 * Gracefully degrades to local-only mode when running standalone or offline.
 */

import {
  buildFieldworkAthleteDossier,
  proposeStrengthMicrocycle,
  getStoredOrchestratedPlan,
  setStoredOrchestratedPlan,
} from "./coach/sztabOrchestrator.mjs";
import { normalizeFieldworkSessionToLoadEvent } from "./coach/crossApp.mjs";

export {
  buildFieldworkAthleteDossier,
  proposeStrengthMicrocycle,
  getStoredOrchestratedPlan,
  setStoredOrchestratedPlan,
};

const CROSS_APP_CACHE_KEY = "fieldwork.crossAppCache";
const PENDING_CROSS_APP_QUEUE_KEY = "fieldwork.pendingCrossAppOps.v1";
const LOAD_BACKFILL_WINDOW_MS = 30 * 24 * 3600 * 1000;
const LOAD_BACKFILL_MAX_EVENTS = 30;

/**
 * Extracts normalized load events for recent completed Fieldwork sessions (last 30 days, up to 30 events)
 * so any sessions logged while offline/before init/on another device are reliably backfilled to /api/coach/load.
 */
export function collectRecentFieldworkLoadEvents(localState, nowMs = Date.now()) {
  const rawSessions = Array.isArray(localState?.adaptive?.sessions)
    ? localState.adaptive.sessions
    : Array.isArray(localState?.legacySessions)
      ? localState.legacySessions
      : [];
  if (rawSessions.length === 0) return [];
  const cutoffMs = nowMs - LOAD_BACKFILL_WINDOW_MS;
  const seen = new Map();
  for (const s of rawSessions) {
    if (!s || typeof s !== "object") continue;
    const ts = Number(s.date);
    if (!Number.isFinite(ts) || ts < cutoffMs || ts > nowMs + 6 * 3600 * 1000) continue;
    const ev = normalizeFieldworkSessionToLoadEvent(s, {});
    if (!ev?.externalEventId) continue;
    seen.set(ev.externalEventId, { ts, ev });
  }
  return [...seen.values()]
    .sort((a, b) => a.ts - b.ts)
    .slice(-LOAD_BACKFILL_MAX_EVENTS)
    .map((entry) => entry.ev);
}

export function readSameOriginIntervalsCredentials() {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return { apiKey: "", athleteId: "" };
    }
    const raw = window.localStorage.getItem("sztab_state_v1");
    if (!raw) return { apiKey: "", athleteId: "" };
    const parsed = JSON.parse(raw);
    const keys = parsed?.localApiKeys && typeof parsed.localApiKeys === "object" ? parsed.localApiKeys : {};
    return {
      apiKey: typeof keys.intervalsApiKey === "string" ? keys.intervalsApiKey.trim() : "",
      athleteId: typeof keys.intervalsAthleteId === "string" ? keys.intervalsAthleteId.trim() : "",
    };
  } catch {
    return { apiKey: "", athleteId: "" };
  }
}

let sdkMod = null;
let sdkModPromise = null;
let sdkRetryNonce = 0;

async function loadSharedSdk({ forceRetry = false } = {}) {
  if (typeof window === "undefined" || !/^https?:$/.test(window.location?.protocol || "")) return null;
  if (sdkMod) return sdkMod;
  if (!sdkModPromise || forceRetry) {
    const specifier =
      sdkRetryNonce > 0
        ? `/shared/auth-sync-sdk.mjs?retry=${sdkRetryNonce}`
        : "/shared/auth-sync-sdk.mjs";
    sdkModPromise = import(specifier)
      .then((mod) => {
        sdkMod = mod;
        return mod;
      })
      .catch(() => {
        sdkRetryNonce += 1;
        return null;
      });
  }
  return sdkModPromise;
}

export function createFieldworkSyncBridge({
  readLocalState,
  writeLocalState,
  hasLocalData,
  mergeLocalAndRemote,
  readDeepSeekKey,
  writeDeepSeekKey,
  clearDeepSeekKey,
  readGeminiKey,
  writeGeminiKey,
  clearGeminiKey,
  onStatusChange,
  onRemoteHydrated,
  onCrossAppUpdated,
  onAuthCallback,
  sdkLoader = loadSharedSdk,
}) {
  let client = null;
  let sdk = null;
  let initInFlight = null;
  let lastBackfilledFingerprint = "";

  function readPendingOps() {
    try {
      if (typeof window === "undefined" || !window.localStorage) return [];
      const raw = window.localStorage.getItem(PENDING_CROSS_APP_QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writePendingOps(ops) {
    try {
      if (typeof window === "undefined" || !window.localStorage) return;
      if (!ops || ops.length === 0) {
        window.localStorage.removeItem(PENDING_CROSS_APP_QUEUE_KEY);
      } else {
        window.localStorage.setItem(PENDING_CROSS_APP_QUEUE_KEY, JSON.stringify(ops.slice(-60)));
      }
    } catch {
      // ignore
    }
  }

  function enqueuePendingOp(op) {
    const existing = readPendingOps();
    writePendingOps([...existing, { ...op, queuedAt: new Date().toISOString() }]);
  }

  async function flushPendingLocalOps() {
    if (!client || !client.getCurrentUser()) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const ops = readPendingOps();
    if (ops.length === 0) return;

    const remaining = [];
    for (let i = 0; i < ops.length; i++) {
      const item = ops[i];
      try {
        if (item?.type === "load" && Array.isArray(item.events) && item.events.length > 0) {
          const res = await client.pushLoadEvents(item.events);
          if (res && res.ok === false && !res.queued) {
            remaining.push(...ops.slice(i));
            break;
          }
        } else if (item?.type === "note" && item.note) {
          const res = await client.createPeerNote(item.note);
          if (res && res.ok === false && !res.queued) {
            remaining.push(...ops.slice(i));
            break;
          }
        }
      } catch {
        remaining.push(...ops.slice(i));
        break;
      }
    }
    writePendingOps(remaining);
  }

  async function backfillRecentSessions({ force = false } = {}) {
    if (!client || !client.getCurrentUser()) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const localState = readLocalState?.();
    const events = collectRecentFieldworkLoadEvents(localState);
    if (events.length === 0) return;
    const fingerprint = events
      .map((e) => `${e.externalEventId}:${e.localDate}:${e.loadScore ?? 0}`)
      .join("|");
    if (!force && fingerprint === lastBackfilledFingerprint) return;
    try {
      const res = await client.pushLoadEvents(events);
      if (!res || res.ok !== false) {
        lastBackfilledFingerprint = fingerprint;
      }
    } catch {
      // client.pushLoadEvents queues internally on failure; retry next sync
    }
  }

  function readCachedCrossApp() {
    try {
      const raw = window.localStorage.getItem(CROSS_APP_CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function writeCachedCrossApp(ctx) {
    try {
      if (ctx) window.localStorage.setItem(CROSS_APP_CACHE_KEY, JSON.stringify(ctx));
    } catch {
      // ignore
    }
  }

  async function refreshCrossAppContext() {
    if (!client || !client.getCurrentUser()) return readCachedCrossApp();
    const ctx = await client.fetchCoachContext(14);
    if (ctx) {
      writeCachedCrossApp(ctx);
      onCrossAppUpdated?.(ctx);
    }
    return ctx || readCachedCrossApp();
  }

  async function init({ forceRetry = false } = {}) {
    if (client) return getStatus();
    if (initInFlight && !forceRetry) return initInFlight;
    const run = (async () => {
      sdk = await sdkLoader({ forceRetry });
      if (!sdk) {
        onStatusChange?.({ available: false, user: null, state: "local_only", revision: 0, error: null });
        return getStatus();
      }
      if (client) return getStatus();

      client = sdk.createCloudSyncClient({
        appId: "fieldwork",
        schemaVersion: 2,
        readLocal: readLocalState,
        writeLocal: (nextState) => {
          writeLocalState(nextState);
          onRemoteHydrated?.(nextState);
        },
        hasLocalData,
        mergeState: mergeLocalAndRemote,
        readSecrets: () => {
          const dsKey = readDeepSeekKey?.() || "";
          const gmKey = readGeminiKey?.() || "";
          return {
            ...(dsKey ? { deepseek_api_key: dsKey } : {}),
            ...(gmKey ? { gemini_api_key: gmKey } : {}),
          };
        },
        writeSecrets: (secrets) => {
          if (typeof secrets?.deepseek_api_key === "string" && secrets.deepseek_api_key) {
            writeDeepSeekKey?.(secrets.deepseek_api_key);
          }
          if (typeof secrets?.gemini_api_key === "string" && secrets.gemini_api_key) {
            writeGeminiKey?.(secrets.gemini_api_key);
          }
        },
        clearSecrets: () => {
          clearDeepSeekKey?.();
          clearGeminiKey?.();
        },
        onStatusChange: (st) => {
          onStatusChange?.({ available: true, ...st });
        },
        onAuthCallback,
      });

      await client.init();
      if (client.getCurrentUser()) {
        await flushPendingLocalOps().catch(() => {});
        await backfillRecentSessions().catch(() => {});
        await refreshCrossAppContext().catch(() => {});
      }
      return getStatus();
    })().finally(() => {
      if (initInFlight === run) initInFlight = null;
    });
    initInFlight = run;
    return run;
  }

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("online", () => {
      if (!client) {
        void init({ forceRetry: true });
      } else if (client.getCurrentUser()) {
        void flushPendingLocalOps()
          .then(() => backfillRecentSessions())
          .catch(() => {});
      }
    });
  }

  function getStatus() {
    if (!client) {
      return { available: Boolean(sdk), user: null, state: sdk ? "signed_out" : "local_only", revision: 0, error: null };
    }
    return { available: true, ...client.getStatus() };
  }

  async function getCapabilities() {
    if (!sdk) sdk = await loadSharedSdk();
    if (!sdk) return { available: false, disableSignup: true, providers: [] };
    return sdk.getIdentityCapabilities();
  }

  async function login(email, password) {
    if (!sdk) throw new Error("Cloud auth is unavailable in standalone local mode.");
    const user = await sdk.login(email, password);
    await client?.init();
    await flushPendingLocalOps().catch(() => {});
    await backfillRecentSessions({ force: true }).catch(() => {});
    await refreshCrossAppContext().catch(() => {});
    return user;
  }

  async function signup(email, password) {
    if (!sdk) throw new Error("Cloud auth is unavailable in standalone local mode.");
    const user = await sdk.signup(email, password);
    await client?.init();
    return user;
  }

  function oauthLogin(provider) {
    if (!sdk) throw new Error("Cloud auth is unavailable in standalone local mode.");
    sdk.oauthLogin(provider);
  }

  async function requestPasswordRecovery(email) {
    if (!sdk) throw new Error("Cloud auth is unavailable in standalone local mode.");
    await sdk.requestPasswordRecovery(email);
  }

  async function acceptInvite(token, password) {
    if (!sdk) throw new Error("Cloud auth is unavailable in standalone local mode.");
    const user = await sdk.acceptInvite(token, password);
    await client?.init();
    await flushPendingLocalOps().catch(() => {});
    await backfillRecentSessions({ force: true }).catch(() => {});
    await refreshCrossAppContext().catch(() => {});
    return user;
  }

  async function completeRecoveryPassword(newPassword) {
    if (!sdk) throw new Error("Cloud auth is unavailable in standalone local mode.");
    await sdk.updateUser({ password: newPassword });
  }

  async function storePasswordCredential({ id, password, name } = {}) {
    try {
      if (typeof sdk?.storeBrowserPasswordCredential === "function") {
        return await sdk.storeBrowserPasswordCredential({ id, password, name });
      }
      if (
        typeof window === "undefined" ||
        typeof navigator === "undefined" ||
        typeof navigator.credentials?.store !== "function" ||
        typeof window.PasswordCredential !== "function"
      ) {
        return false;
      }
      const cleanId = typeof id === "string" ? id.trim() : "";
      if (!cleanId || typeof password !== "string" || !password) return false;
      const cred = new window.PasswordCredential({
        id: cleanId,
        password,
        ...(name ? { name: String(name) } : {}),
      });
      await navigator.credentials.store(cred);
      return true;
    } catch {
      return false;
    }
  }

  async function signOut({ clearLocalSecrets = true } = {}) {
    lastBackfilledFingerprint = "";
    if (!client) return;
    await client.signOut({ clearLocalSecrets });
  }

  function schedulePush(delayMs = 1200) {
    client?.schedulePush(delayMs);
  }

  async function syncNow() {
    if (!client) return;
    await client.syncNow("push");
    if (client.getCurrentUser()) {
      await flushPendingLocalOps().catch(() => {});
      await backfillRecentSessions().catch(() => {});
    }
    await refreshCrossAppContext().catch(() => {});
  }

  async function pushDeepSeekKey(apiKey) {
    if (!client || !client.getCurrentUser()) return;
    await client.pushSecrets({ deepseek_api_key: apiKey ? apiKey.trim() : null });
  }

  async function pushProviderKeys({ deepseekApiKey, geminiApiKey } = {}) {
    if (!client || !client.getCurrentUser()) return;
    const payload = {};
    if (deepseekApiKey !== undefined) {
      payload.deepseek_api_key = deepseekApiKey ? String(deepseekApiKey).trim() : null;
    }
    if (geminiApiKey !== undefined) {
      payload.gemini_api_key = geminiApiKey ? String(geminiApiKey).trim() : null;
    }
    if (Object.keys(payload).length > 0) {
      await client.pushSecrets(payload);
    }
  }

  async function pushLoadAndNotes(events = [], notes = []) {
    if (!client || !client.getCurrentUser()) {
      if (events.length > 0) {
        enqueuePendingOp({ type: "load", events });
      }
      for (const n of notes) {
        enqueuePendingOp({ type: "note", note: n });
      }
      return;
    }
    await flushPendingLocalOps().catch(() => {});
    if (events.length > 0) {
      try {
        const res = await client.pushLoadEvents(events);
        if (res && res.ok === false && !res.queued) {
          enqueuePendingOp({ type: "load", events });
        }
      } catch {
        enqueuePendingOp({ type: "load", events });
      }
    }
    for (const n of notes) {
      try {
        const res = await client.createPeerNote(n);
        if (res && res.ok === false && !res.queued) {
          enqueuePendingOp({ type: "note", note: n });
        }
      } catch {
        enqueuePendingOp({ type: "note", note: n });
      }
    }
    await refreshCrossAppContext().catch(() => {});
  }

  async function ackPeerNote(noteId) {
    if (!client) return { ok: false };
    const res = await client.ackPeerNote(noteId);
    const cached = readCachedCrossApp();
    if (cached && Array.isArray(cached.activePeerNotes)) {
      cached.activePeerNotes = cached.activePeerNotes.filter((n) => n.id !== noteId);
      writeCachedCrossApp(cached);
      onCrossAppUpdated?.(cached);
    }
    return res;
  }

  async function leavePeerNote(note) {
    if (!client) return { ok: false };
    const allowedTargets = new Set(["biegatak", "cruxlab", "sztab"]);
    const toApp = allowedTargets.has(note?.toApp) ? note.toApp : "biegatak";
    const res = await client.createPeerNote({ fromApp: "fieldwork", ...note, toApp });
    await refreshCrossAppContext().catch(() => {});
    return res;
  }

  async function authedFetch(url, options = {}, fetchImpl = globalThis.fetch) {
    if (typeof fetchImpl !== "function") {
      throw new Error("Fetch is unavailable in this environment.");
    }
    const makeHeaders = () => {
      const token = sdk?.getUser?.()?.token?.access_token || client?.getCurrentUser?.()?.token?.access_token || "";
      return {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      };
    };
    let resp = await fetchImpl(url, { ...options, headers: makeHeaders() });
    if (resp.status === 401 && typeof sdk?.refreshSession === "function") {
      await sdk.refreshSession().catch(() => null);
      resp = await fetchImpl(url, { ...options, headers: makeHeaders() });
    }
    return resp;
  }

  async function fetchIntervalsWorkouts({ oldest, newest, fetchImpl = globalThis.fetch } = {}) {
    const creds = readSameOriginIntervalsCredentials();
    const resp = await authedFetch(
      "/api/intervals/workouts",
      {
        method: "POST",
        body: JSON.stringify({
          ...(oldest ? { oldest } : {}),
          ...(newest ? { newest } : {}),
          ...(creds.apiKey ? { apiKey: creds.apiKey } : {}),
          ...(creds.athleteId ? { athleteId: creds.athleteId } : {}),
        }),
      },
      fetchImpl,
    );
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      if (resp.status === 401) {
        throw new Error("Your PAWEL-DOS Cloud Sync session expired (401). Sign in again via AI Coach & Cloud Sync, then retry.");
      }
      throw new Error(json?.error || `Intervals.icu sync failed (HTTP ${resp.status}).`);
    }

    let biegatakCloudState = null;
    try {
      const hasLocalBt = typeof window !== "undefined" && Boolean(window.localStorage?.getItem("biegatak.snapshotCoachStore.v1"));
      if (!hasLocalBt) {
        const btRes = await authedFetch("/api/sync/state/biegatak", { method: "GET" }, fetchImpl);
        if (btRes.ok) {
          const btJson = await btRes.json().catch(() => null);
          biegatakCloudState = btJson?.state || btJson || null;
        }
      }
    } catch {
      // best-effort fallback only
    }

    return { ...json, biegatakCloudState };
  }

  async function pushIntervalsWorkouts({ workouts = [], deleteEventIds = [], fetchImpl = globalThis.fetch } = {}) {
    const creds = readSameOriginIntervalsCredentials();
    const resp = await authedFetch(
      "/api/intervals/workouts/upsert",
      {
        method: "POST",
        body: JSON.stringify({
          workouts,
          deleteEventIds,
          ...(creds.apiKey ? { apiKey: creds.apiKey } : {}),
          ...(creds.athleteId ? { athleteId: creds.athleteId } : {}),
        }),
      },
      fetchImpl,
    );
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      if (resp.status === 401) {
        throw new Error("Your PAWEL-DOS Cloud Sync session expired (401). Sign in again via AI Coach & Cloud Sync, then retry.");
      }
      throw new Error(json?.error || `Intervals.icu push failed (HTTP ${resp.status}).`);
    }
    return json;
  }

  return {
    init,
    retryInit: () => init({ forceRetry: true }),
    getStatus,
    getCapabilities,
    login,
    signup,
    oauthLogin,
    requestPasswordRecovery,
    acceptInvite,
    completeRecoveryPassword,
    storePasswordCredential,
    signOut,
    schedulePush,
    syncNow,
    pushDeepSeekKey,
    pushProviderKeys,
    pushLoadAndNotes,
    ackPeerNote,
    leavePeerNote,
    refreshCrossAppContext,
    fetchIntervalsWorkouts,
    pushIntervalsWorkouts,
    getCachedCrossApp: readCachedCrossApp,
    getAthleteDossier: (checkIn = null, now = Date.now()) =>
      buildFieldworkAthleteDossier(readLocalState?.() || {}, checkIn, readCachedCrossApp(), now),
    proposeSztabMicrocycle: (directive, checkIn = null, now = Date.now()) =>
      proposeStrengthMicrocycle(directive, {
        state: readLocalState?.() || {},
        checkIn,
        crossAppContext: readCachedCrossApp(),
        now,
      }),
    getOrchestratedPlan: () => getStoredOrchestratedPlan(readLocalState?.() || {}),
    setOrchestratedPlan: (plan) => setStoredOrchestratedPlan(plan, readLocalState?.() || {}),
    getOrchestratedSchedule: () => readLocalState?.()?.adaptive?.orchestratedSchedule || {},
  };
}

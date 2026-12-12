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

export {
  buildFieldworkAthleteDossier,
  proposeStrengthMicrocycle,
  getStoredOrchestratedPlan,
  setStoredOrchestratedPlan,
};

const CROSS_APP_CACHE_KEY = "fieldwork.crossAppCache";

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
}) {
  let client = null;
  let sdk = null;
  let initInFlight = null;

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
      sdk = await loadSharedSdk({ forceRetry });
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
        await refreshCrossAppContext().catch(() => {});
      }
      return getStatus();
    })().finally(() => {
      if (initInFlight === run) initInFlight = null;
    });
    initInFlight = run;
    return run;
  }

  if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
      if (!client) void init({ forceRetry: true });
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
    if (!client) return;
    await client.signOut({ clearLocalSecrets });
  }

  function schedulePush(delayMs = 1200) {
    client?.schedulePush(delayMs);
  }

  async function syncNow() {
    if (!client) return;
    await client.syncNow("push");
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
    if (!client || !client.getCurrentUser()) return;
    if (events.length > 0) {
      await client.pushLoadEvents(events);
    }
    for (const n of notes) {
      await client.createPeerNote(n);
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

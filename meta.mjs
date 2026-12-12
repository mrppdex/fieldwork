const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const FIELDWORK_APP_META = Object.freeze({
  id: "strength",
  version: "1.0.0",
  gitUpdatedAt: "2026-12-11",
  gitCommit: "5be0304",
});

export function normalizeGitDate(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return ISO_DATE_RE.test(trimmed) ? trimmed : null;
}

export function formatFieldworkVersionLabel(meta = FIELDWORK_APP_META) {
  const version =
    typeof meta?.version === "string" && meta.version.trim()
      ? meta.version.trim()
      : FIELDWORK_APP_META.version;
  const gitUpdatedAt = normalizeGitDate(meta?.gitUpdatedAt);
  return gitUpdatedAt
    ? `v${version} · updated ${gitUpdatedAt}`
    : `v${version} · git date unavailable`;
}

export function mergeFieldworkAppMeta(base = FIELDWORK_APP_META, remoteEntry = null) {
  const baseVersion =
    typeof base?.version === "string" && base.version.trim()
      ? base.version.trim()
      : FIELDWORK_APP_META.version;
  const remoteVersion =
    typeof remoteEntry?.version === "string" && remoteEntry.version.trim()
      ? remoteEntry.version.trim()
      : null;
  const gitUpdatedAt =
    normalizeGitDate(remoteEntry?.gitUpdatedAt) ||
    normalizeGitDate(base?.gitUpdatedAt) ||
    null;
  const gitCommit =
    (typeof remoteEntry?.gitCommit === "string" && remoteEntry.gitCommit.trim()) ||
    (typeof base?.gitCommit === "string" && base.gitCommit.trim()) ||
    null;
  return {
    id: "strength",
    version: remoteVersion || baseVersion,
    gitUpdatedAt,
    gitCommit,
  };
}

export async function refreshFieldworkAppMeta(
  fetchImpl = globalThis.fetch,
  base = FIELDWORK_APP_META,
  { force = false } = {},
) {
  const fallback = mergeFieldworkAppMeta(base, null);
  if (typeof fetchImpl !== "function") return fallback;
  if (!force) {
    if (
      typeof window === "undefined" ||
      !/^https?:$/.test(window.location?.protocol || "")
    ) {
      return fallback;
    }
  }
  try {
    const res = await fetchImpl("/shared/app-versions.json", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-cache",
    });
    if (!res || !res.ok) return fallback;
    const payload = await res.json().catch(() => null);
    const entry = payload?.apps?.strength ?? payload?.apps?.fieldwork ?? null;
    if (!entry || typeof entry !== "object") return fallback;
    return mergeFieldworkAppMeta(fallback, entry);
  } catch {
    return fallback;
  }
}

// Syncs schedule checkmarks across devices through a secret GitHub gist.
//
// The gist holds one JSON file:
//   { "days": { "2026-12-02": ["item-id", ...] }, "updated": "<iso time>" }
//
// Each device keeps its own copy in localStorage (see Schedule.jsx) and a
// queue of pending toggles. When it syncs, it fetches the gist, replays the
// pending toggles on top, and writes the result back. With one person tapping,
// that keeps every device consistent without a real server.
//
// The token (a GitHub token with only the "gist" scope) is pasted once per
// device and stays in that browser's localStorage. It is never in the code.

const TOKEN_KEY = "fp_gist_token";
const GIST_ID_KEY = "fp_gist_id";
const PENDING_KEY = "fp_schedule_pending";
const FILE_NAME = "fp-schedule.json";
const KEEP_DAYS = 7;
const API = "https://api.github.com";

export const TOKEN_URL =
  "https://github.com/settings/tokens/new?scopes=gist&description=varali.github.io%20schedule%20sync";

// ── localStorage helpers ──────────────────────────────────────────────

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked: sync settings just won't persist.
  }
}

export function getToken() {
  return read(TOKEN_KEY) || "";
}

export function isConfigured() {
  return Boolean(getToken());
}

export function disconnect() {
  write(TOKEN_KEY, null);
  write(GIST_ID_KEY, null);
  write(PENDING_KEY, null);
}

// Pending toggles: [{ day, id, checked }], oldest first.
function loadPending() {
  try {
    const list = JSON.parse(read(PENDING_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function savePending(list) {
  write(PENDING_KEY, list.length ? JSON.stringify(list) : null);
}

export function queueToggle(day, id, checked) {
  savePending([...loadPending(), { day, id, checked }]);
}

export function hasPending() {
  return loadPending().length > 0;
}

// Replay queued toggles for `day` on top of a list of checked ids, so taps
// made while a sync was in flight don't flicker away.
export function withPending(day, ids) {
  const set = new Set(ids);
  for (const op of loadPending()) {
    if (op.day !== day) continue;
    if (op.checked) set.add(op.id);
    else set.delete(op.id);
  }
  return set;
}

// ── GitHub API ────────────────────────────────────────────────────────

class SyncError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind; // "auth" | "network" | "other"
  }
}

async function api(path, { method = "GET", body, token } = {}) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      cache: "no-store",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new SyncError("Can't reach GitHub", "network");
  }
  if (res.status === 401 || res.status === 403) {
    throw new SyncError("GitHub didn't accept the token", "auth");
  }
  if (!res.ok) throw new SyncError(`GitHub error ${res.status}`, "other");
  return res.json();
}

function parseFile(gist) {
  const file = gist?.files?.[FILE_NAME];
  if (!file) return { days: {} };
  try {
    const data = JSON.parse(file.content || "{}");
    return { days: data.days && typeof data.days === "object" ? data.days : {} };
  } catch {
    return { days: {} };
  }
}

// Find the sync gist (or make one) and remember its id on this device.
async function findOrCreateGist(token) {
  const known = read(GIST_ID_KEY);
  if (known) {
    try {
      return await api(`/gists/${known}`, { token });
    } catch (err) {
      if (err.kind !== "other") throw err;
      write(GIST_ID_KEY, null); // deleted or wrong id: look it up again
    }
  }
  for (let page = 1; page <= 5; page++) {
    const list = await api(`/gists?per_page=100&page=${page}`, { token });
    const match = list.find((g) => g.files && g.files[FILE_NAME]);
    if (match) {
      write(GIST_ID_KEY, match.id);
      return api(`/gists/${match.id}`, { token });
    }
    if (list.length < 100) break;
  }
  const created = await api("/gists", {
    method: "POST",
    token,
    body: {
      description: "varali.github.io schedule checkmarks",
      public: false,
      files: { [FILE_NAME]: { content: JSON.stringify({ days: {} }, null, 2) } },
    },
  });
  write(GIST_ID_KEY, created.id);
  return created;
}

function pruneDays(days, todayKey) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - KEEP_DAYS);
  const y = cutoff.getFullYear();
  const m = String(cutoff.getMonth() + 1).padStart(2, "0");
  const d = String(cutoff.getDate()).padStart(2, "0");
  const cutoffKey = `${y}-${m}-${d}`;
  const kept = {};
  for (const [day, ids] of Object.entries(days)) {
    if (day >= cutoffKey || day === todayKey) kept[day] = ids;
  }
  return kept;
}

// Pull the latest checkmarks, push any pending toggles, and return the
// up-to-date list of checked ids for `todayKey`.
export async function sync(todayKey) {
  const token = getToken();
  if (!token) throw new SyncError("Sync isn't set up", "auth");

  const gist = await findOrCreateGist(token);
  const { days } = parseFile(gist);
  const pending = loadPending();

  if (pending.length === 0) {
    return days[todayKey] || [];
  }

  const merged = { ...days };
  for (const { day, id, checked } of pending) {
    const set = new Set(merged[day] || []);
    if (checked) set.add(id);
    else set.delete(id);
    merged[day] = [...set];
  }
  const next = pruneDays(merged, todayKey);

  await api(`/gists/${gist.id}`, {
    method: "PATCH",
    token,
    body: {
      files: {
        [FILE_NAME]: {
          content: JSON.stringify({ days: next, updated: new Date().toISOString() }, null, 2),
        },
      },
    },
  });

  // Only clear what we just wrote; taps made during the request stay queued.
  savePending(loadPending().slice(pending.length));
  return next[todayKey] || [];
}

// Save a token after checking it works. Resolves to today's checked ids.
export async function connect(token, todayKey) {
  const clean = token.trim();
  const previous = getToken();
  write(TOKEN_KEY, clean);
  try {
    return await sync(todayKey);
  } catch (err) {
    write(TOKEN_KEY, previous || null);
    throw err;
  }
}

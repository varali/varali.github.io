// Syncs the routine and its checkmarks across devices through a secret GitHub
// gist. The routine (fp-routine.json) lives only there and in this browser,
// never in the public repo.
//
// The gist holds one JSON file:
//   {
//     "days":  { "2026-12-02": ["item-id", ...] },
//     "notes": { "2026-12-03": { "outfit": "black knit + wide-leg jeans" } },
//     "tasks": { "2026-12-18": [{ "id", "text", "time"?, "done"?, "from"? }] },
//     "updated": "<iso time>"
//   }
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
const NOTES_KEY = "fp_schedule_notes";
const TASKS_KEY = "fp_schedule_tasks";
const FILE_NAME = "fp-schedule.json";
const ROUTINE_FILE = "fp-routine.json";
const ROUTINE_KEY = "fp_routine";
const ROUTINE_DIRTY_KEY = "fp_routine_dirty";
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
  write(ROUTINE_DIRTY_KEY, null);
}

// ── Routine (cached in this browser, source of truth in the gist) ─────

export function loadRoutineCache() {
  try {
    return JSON.parse(read(ROUTINE_KEY) || "null");
  } catch {
    return null;
  }
}

// Save a routine edit locally and mark it to be pushed on the next sync.
export function saveRoutineLocal(routine, { dirty = true } = {}) {
  write(ROUTINE_KEY, JSON.stringify(routine));
  if (dirty) write(ROUTINE_DIRTY_KEY, "1");
}

export function routineIsDirty() {
  return read(ROUTINE_DIRTY_KEY) === "1";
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

export function queueNote(day, key, value) {
  savePending([...loadPending(), { kind: "note", day, key, value }]);
}

// One-off tasks: { action: "add", task } | { action: "done", id, done }
// | { action: "remove", id } | { action: "move", id, to }
export function queueTask(day, change) {
  savePending([...loadPending(), { kind: "task", day, ...change }]);
}

// ── One-off tasks, kept per date ──────────────────────────────────────

export function newTaskId() {
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function loadTasks() {
  try {
    const tasks = JSON.parse(read(TASKS_KEY) || "{}");
    return tasks && typeof tasks === "object" ? tasks : {};
  } catch {
    return {};
  }
}

export function saveTasks(tasks) {
  write(TASKS_KEY, JSON.stringify(pruneTasks(tasks)));
}

export function applyTaskChange(tasks, day, change) {
  const next = { ...tasks };
  const list = [...(next[day] || [])];
  if (change.action === "add") {
    next[day] = [...list.filter((t) => t.id !== change.task.id), change.task];
  } else if (change.action === "done") {
    next[day] = list.map((t) => (t.id === change.id ? { ...t, done: change.done } : t));
  } else if (change.action === "remove") {
    next[day] = list.filter((t) => t.id !== change.id);
  } else if (change.action === "move") {
    const task = list.find((t) => t.id === change.id);
    next[day] = list.filter((t) => t.id !== change.id);
    if (task) {
      const moved = { ...task, done: false, from: task.from || day };
      next[change.to] = [...(next[change.to] || []).filter((t) => t.id !== task.id), moved];
    }
  }
  for (const key of [day, change.to]) {
    if (key && next[key] && next[key].length === 0) delete next[key];
  }
  return next;
}

// Finished tasks are dropped once they're a week old; unfinished ones stay
// until you keep them or let them go.
function pruneTasks(tasks) {
  const cutoffKey = cutoffDayKey();
  const kept = {};
  for (const [day, list] of Object.entries(tasks)) {
    if (!Array.isArray(list)) continue;
    const keep = day >= cutoffKey ? list : list.filter((t) => !t.done);
    if (keep.length) kept[day] = keep;
  }
  return kept;
}

// Replay queued task changes on top of tasks from the gist.
export function tasksWithPending(tasks) {
  return loadPending()
    .filter((op) => op.kind === "task")
    .reduce((acc, op) => applyTaskChange(acc, op.day, op), tasks);
}

// ── Notes (e.g. tomorrow's outfit), kept per date on this device ─────

export function loadNotes() {
  try {
    const notes = JSON.parse(read(NOTES_KEY) || "{}");
    return notes && typeof notes === "object" ? notes : {};
  } catch {
    return {};
  }
}

export function saveNotes(notes) {
  write(NOTES_KEY, JSON.stringify(pruneDays(notes, "")));
}

export function getNote(notes, day, key) {
  return notes?.[day]?.[key] || "";
}

export function setNote(notes, day, key, value) {
  const dayNotes = { ...(notes[day] || {}) };
  if (value) dayNotes[key] = value;
  else delete dayNotes[key];
  const next = { ...notes };
  if (Object.keys(dayNotes).length) next[day] = dayNotes;
  else delete next[day];
  return next;
}

function applyOps(days, notes, ops, tasks = {}) {
  const nextDays = { ...days };
  let nextNotes = { ...notes };
  let nextTasks = { ...tasks };
  for (const op of ops) {
    if (op.kind === "note") {
      nextNotes = setNote(nextNotes, op.day, op.key, op.value);
    } else if (op.kind === "task") {
      nextTasks = applyTaskChange(nextTasks, op.day, op);
    } else {
      const set = new Set(nextDays[op.day] || []);
      if (op.checked) set.add(op.id);
      else set.delete(op.id);
      nextDays[op.day] = [...set];
    }
  }
  return { days: nextDays, notes: nextNotes, tasks: nextTasks };
}

export function hasPending() {
  return loadPending().length > 0;
}

// Replay queued toggles for `day` on top of a list of checked ids, so taps
// made while a sync was in flight don't flicker away.
export function withPending(day, ids) {
  const set = new Set(ids);
  for (const op of loadPending()) {
    if (op.day !== day || op.kind) continue; // checkmarks only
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

// Replay queued note edits on top of notes from the gist.
export function notesWithPending(notes) {
  const notesOnly = loadPending().filter((op) => op.kind === "note");
  return applyOps({}, notes, notesOnly).notes;
}

function parseRoutine(gist) {
  const file = gist?.files?.[ROUTINE_FILE];
  if (!file) return null;
  try {
    return JSON.parse(file.content || "null");
  } catch {
    return null;
  }
}

function parseFile(gist) {
  const file = gist?.files?.[FILE_NAME];
  if (!file) return { days: {}, notes: {}, tasks: {} };
  try {
    const data = JSON.parse(file.content || "{}");
    const isObj = (v) => v && typeof v === "object";
    return {
      days: isObj(data.days) ? data.days : {},
      notes: isObj(data.notes) ? data.notes : {},
      tasks: isObj(data.tasks) ? data.tasks : {},
    };
  } catch {
    return { days: {}, notes: {}, tasks: {} };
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

function cutoffDayKey() {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - KEEP_DAYS);
  const y = cutoff.getFullYear();
  const m = String(cutoff.getMonth() + 1).padStart(2, "0");
  const d = String(cutoff.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function pruneDays(days, todayKey) {
  // Works for both checkmarks and notes: drops dates older than KEEP_DAYS,
  // keeps today and anything in the future (like tomorrow's outfit).
  const cutoffKey = cutoffDayKey();
  const kept = {};
  for (const [day, ids] of Object.entries(days)) {
    if (day >= cutoffKey || day === todayKey) kept[day] = ids;
  }
  return kept;
}

// Pull the latest routine, checkmarks and notes, push anything changed here,
// and return { ids: checked ids for `todayKey`, notes, routine }.
// `routine` is null when the gist doesn't have one yet.
export async function sync(todayKey) {
  const token = getToken();
  if (!token) throw new SyncError("Sync isn't set up", "auth");

  const gist = await findOrCreateGist(token);
  const remote = parseFile(gist);
  const pending = loadPending();
  const pushRoutine = routineIsDirty();
  const localRoutine = pushRoutine ? loadRoutineCache() : null;

  if (pending.length === 0 && !pushRoutine) {
    return {
      ids: remote.days[todayKey] || [],
      notes: remote.notes,
      tasks: remote.tasks,
      routine: parseRoutine(gist),
    };
  }

  const files = {};
  let days = remote.days;
  let notes = remote.notes;
  let tasks = remote.tasks;
  if (pending.length) {
    const merged = applyOps(remote.days, remote.notes, pending, remote.tasks);
    days = pruneDays(merged.days, todayKey);
    notes = pruneDays(merged.notes, todayKey);
    tasks = pruneTasks(merged.tasks);
    files[FILE_NAME] = {
      content: JSON.stringify(
        { days, notes, tasks, updated: new Date().toISOString() },
        null,
        2
      ),
    };
  }
  if (pushRoutine && localRoutine) {
    files[ROUTINE_FILE] = { content: JSON.stringify(localRoutine, null, 2) };
  }

  await api(`/gists/${gist.id}`, { method: "PATCH", token, body: { files } });

  // Only clear what we just wrote; changes made during the request stay queued.
  savePending(loadPending().slice(pending.length));
  if (pushRoutine && JSON.stringify(loadRoutineCache()) === JSON.stringify(localRoutine)) {
    write(ROUTINE_DIRTY_KEY, null);
  }
  return {
    ids: days[todayKey] || [],
    notes,
    tasks,
    routine: localRoutine || parseRoutine(gist),
  };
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

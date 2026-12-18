import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import { DAYS, buildWeek, normalizeRoutine, emptyRoutine } from "../data/schedule";
import * as gistSync from "../utils/scheduleSync";
import RoutineEditor from "../components/RoutineEditor";
import { STOIC_QUOTES } from "../data/quotes";
import {
  dayTimes,
  quoteFor,
  minutesNow,
  workdayNudges,
  formatMinutes,
  formatTaskTime,
} from "../utils/workday";
import styles from "./Schedule.module.css";

const KEY_PREFIX = "fp_schedule_";
const KEEP_DAYS = 7;

// ── Date + storage helpers ────────────────────────────────────────────

// Local calendar date (the device's time zone, i.e. Denver), never UTC.
function dateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function loadChecked(key) {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + key);
    const ids = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids : []);
  } catch {
    return new Set();
  }
}

function saveChecked(key, checked) {
  try {
    localStorage.setItem(KEY_PREFIX + key, JSON.stringify([...checked]));
  } catch {
    // Storage full or blocked (private mode): checkmarks just won't persist.
  }
}

// Remove day keys older than KEEP_DAYS, plus the old to-do list key.
function cleanupOldKeys(todayKey) {
  try {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - KEEP_DAYS);
    const cutoffKey = dateKey(cutoff);
    const stale = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k === "fp_schedule") stale.push(k);
      else if (k.startsWith(KEY_PREFIX)) {
        const day = k.slice(KEY_PREFIX.length);
        if (day < cutoffKey && day !== todayKey) stale.push(k);
      }
    }
    stale.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage errors.
  }
}

function dateFromKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function formatHeading(date) {
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function nextDayKey(key) {
  const d = dateFromKey(key);
  d.setDate(d.getDate() + 1);
  return dateKey(d);
}

// Text box under "Plan tomorrow's outfit". Saves when you press Enter or
// leave the box; shows the saved value whenever you're not typing in it.
function OutfitInput({ value, onSave }) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  return (
    <input
      type="text"
      className={styles.outfitInput}
      placeholder="tomorrow's outfit…"
      aria-label="Tomorrow's outfit"
      value={focused ? draft : value}
      onFocus={() => {
        setDraft(value);
        setFocused(true);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        if (draft.trim() !== value) onSave(draft.trim());
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

// "Some quote. -Seneca" -> ["Some quote.", "Seneca"]
function splitQuote(quote) {
  const m = String(quote || "").match(/^(.*?)\s+[-–—]\s*([^-–—]{2,40})$/);
  return m ? [m[1], m[2].trim()] : [quote || "", ""];
}

function shortDay(key, todayKey) {
  const d = dateFromKey(key);
  const days = Math.round((dateFromKey(todayKey) - d) / 86400000);
  if (days === 1) return "yesterday";
  if (days < 7) return d.toLocaleDateString("en-US", { weekday: "short" }).toLowerCase();
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" }).toLowerCase();
}

// "add a task" box: text, optional time, and whether it's for today or tomorrow.
function TaskComposer({ onAdd }) {
  const [text, setText] = useState("");
  const [time, setTime] = useState("");
  const [when, setWhen] = useState("today");
  function submit(e) {
    e.preventDefault();
    if (!text.trim()) return;
    onAdd(when, text.trim(), time.trim());
    setText("");
    setTime("");
  }
  return (
    <form className={styles.composer} onSubmit={submit}>
      <input
        className={styles.composerTime}
        value={time}
        onChange={(e) => setTime(e.target.value)}
        placeholder="14:00"
        aria-label="Task time (optional)"
      />
      <input
        className={styles.composerText}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={when === "today" ? "add a task for today…" : "add a task for tomorrow…"}
        aria-label="New task"
      />
      <div className={styles.whenToggle} role="radiogroup" aria-label="When">
        {["today", "tomorrow"].map((w) => (
          <button
            key={w}
            type="button"
            role="radio"
            aria-checked={when === w}
            className={when === w ? styles.whenActive : ""}
            onClick={() => setWhen(w)}
          >
            {w}
          </button>
        ))}
      </div>
      <button type="submit" className={styles.composerAdd} aria-label="Add task">
        +
      </button>
    </form>
  );
}

// ── Page ──────────────────────────────────────────────────────────────

export default function Schedule({ onLogout }) {
  const [todayKey, setTodayKey] = useState(() => dateKey());
  const [checked, setChecked] = useState(() => loadChecked(dateKey()));
  const [peekIndex, setPeekIndex] = useState(null); // null = today
  const [openOverrides, setOpenOverrides] = useState({});
  const [notes, setNotes] = useState(() => gistSync.loadNotes());
  const [tasks, setTasks] = useState(() => gistSync.loadTasks());
  const [nowMin, setNowMin] = useState(() => minutesNow());
  const [quotesDraft, setQuotesDraft] = useState(null); // null = not editing
  const [routine, setRoutine] = useState(() => normalizeRoutine(gistSync.loadRoutineCache()));
  const [editing, setEditing] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [firstSyncDone, setFirstSyncDone] = useState(false);
  const fileInput = useRef(null);

  const todayRef = useRef(todayKey);

  // ── Cross-device sync (secret GitHub gist) ──
  const [syncStatus, setSyncStatus] = useState(() =>
    gistSync.isConfigured() ? "syncing" : "off"
  ); // off | syncing | synced | offline | error
  const [syncMessage, setSyncMessage] = useState("");
  const [syncPanelOpen, setSyncPanelOpen] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const syncing = useRef(false);
  const syncAgain = useRef(false);
  const pushTimer = useRef(null);

  // A routine from the gist replaces the local copy unless this device has
  // edits that haven't been pushed yet.
  const applyRemoteRoutine = useCallback((remoteRoutine) => {
    if (gistSync.routineIsDirty()) return;
    const next = normalizeRoutine(remoteRoutine);
    if (!next) return;
    setRoutine(next);
    gistSync.saveRoutineLocal(next, { dirty: false });
  }, []);

  const runSync = useCallback(async () => {
    if (!gistSync.isConfigured()) return;
    if (syncing.current) {
      syncAgain.current = true;
      return;
    }
    syncing.current = true;
    setSyncStatus("syncing");
    try {
      do {
        syncAgain.current = false;
        const day = todayRef.current;
        const result = await gistSync.sync(day);
        if (day === todayRef.current) {
          const next = gistSync.withPending(day, result.ids);
          setChecked(next);
          saveChecked(day, next);
        }
        const nextNotes = gistSync.notesWithPending(result.notes);
        setNotes(nextNotes);
        gistSync.saveNotes(nextNotes);
        const nextTasks = gistSync.tasksWithPending(result.tasks || {});
        setTasks(nextTasks);
        gistSync.saveTasks(nextTasks);
        applyRemoteRoutine(result.routine);
      } while (syncAgain.current);
      setSyncStatus(gistSync.hasPending() ? "syncing" : "synced");
      setSyncMessage("");
    } catch (err) {
      if (err.kind === "network") {
        setSyncStatus("offline");
        setSyncMessage("Offline. Your taps are saved here and will sync later.");
      } else {
        setSyncStatus("error");
        setSyncMessage(err.message);
      }
    } finally {
      syncing.current = false;
      setFirstSyncDone(true);
    }
  }, [applyRemoteRoutine]);

  // Roll over at midnight, and pull the latest checkmarks whenever the page
  // comes back into view, plus every couple of minutes while it's open.
  useEffect(() => {
    const check = () => {
      setNowMin(minutesNow());
      const now = dateKey();
      if (todayRef.current !== now) {
        todayRef.current = now;
        setTodayKey(now);
        setChecked(loadChecked(now));
        setPeekIndex(null);
        setOpenOverrides({});
      }
    };
    const refresh = () => {
      check();
      runSync();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    let ticks = 0;
    const timer = setInterval(() => {
      check();
      ticks += 1;
      if (ticks % 2 === 0 && document.visibilityState === "visible") runSync();
    }, 60 * 1000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    runSync();
    return () => {
      clearInterval(timer);
      clearTimeout(pushTimer.current);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [runSync]);

  useEffect(() => {
    cleanupOldKeys(todayKey);
  }, [todayKey]);

  function toggle(id) {
    const next = new Set(checked);
    const nowChecked = !next.has(id);
    if (nowChecked) next.add(id);
    else next.delete(id);
    setChecked(next);
    saveChecked(todayKey, next);
    if (gistSync.isConfigured()) {
      gistSync.queueToggle(todayKey, id, nowChecked);
      schedulePush();
    }
    return next;
  }

  function schedulePush() {
    setSyncStatus("syncing");
    clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(runSync, 700);
  }

  const tomorrowKey = nextDayKey(todayKey);

  // ── One-off tasks ──
  function changeTask(day, change) {
    const next = gistSync.applyTaskChange(tasks, day, change);
    setTasks(next);
    gistSync.saveTasks(next);
    if (gistSync.isConfigured()) {
      gistSync.queueTask(day, change);
      schedulePush();
    }
  }

  function addTask(when, text, time) {
    const task = { id: gistSync.newTaskId(), text, ...(time ? { time } : {}) };
    changeTask(when === "tomorrow" ? tomorrowKey : todayKey, { action: "add", task });
  }

  const todayTasks = tasks[todayKey] || [];
  const tomorrowTasks = tasks[tomorrowKey] || [];
  const leftovers = Object.keys(tasks)
    .filter((d) => d < todayKey)
    .sort()
    .flatMap((d) => tasks[d].filter((t) => !t.done).map((t) => ({ ...t, day: d })));

  function saveOutfit(planItemId, value) {
    const next = gistSync.setNote(notes, tomorrowKey, "outfit", value);
    setNotes(next);
    gistSync.saveNotes(next);
    if (gistSync.isConfigured()) {
      gistSync.queueNote(tomorrowKey, "outfit", value);
      schedulePush();
    }
    // Planning the outfit counts as doing the task.
    if (value && !checked.has(planItemId)) toggle(planItemId);
  }

  // ── Routine editing ──
  function commitRoutine(next) {
    setRoutine(next);
    gistSync.saveRoutineLocal(next);
    if (gistSync.isConfigured()) schedulePush();
  }

  function saveDay(dayKey, sections, copyTo) {
    const next = structuredClone(routine);

    // 🌙 is per item, not per day: when it changes here, apply it to the
    // same item (same wording) on every other day too.
    const earlyBefore = new Map(
      routine.days[dayKey].sections.flatMap((s) => s.items).map((i) => [i.text, Boolean(i.early)])
    );
    const earlyChanged = new Map(
      sections
        .flatMap((s) => s.items)
        .filter((i) => earlyBefore.get(i.text) !== Boolean(i.early))
        .map((i) => [i.text, Boolean(i.early)])
    );
    if (earlyChanged.size) {
      for (const key of Object.keys(next.days)) {
        if (key === dayKey) continue;
        for (const section of next.days[key].sections) {
          for (const item of section.items) {
            if (!earlyChanged.has(item.text)) continue;
            if (earlyChanged.get(item.text)) item.early = true;
            else delete item.early;
          }
        }
      }
    }

    next.days[dayKey].sections = sections;
    copyTo.forEach((k) => {
      next.days[k].sections = structuredClone(sections);
    });
    commitRoutine(next);
    setEditing(false);
  }

  async function handleImport(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const next = normalizeRoutine(JSON.parse(await file.text()));
      if (!next) throw new Error("not a routine");
      commitRoutine(next);
      setImportMessage("");
    } catch {
      setImportMessage("That file doesn't look like a routine backup.");
    }
  }

  function downloadBackup() {
    const blob = new Blob([JSON.stringify(routine, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `routine-backup-${todayKey}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleConnect(e) {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setSyncStatus("syncing");
    setSyncMessage("");
    // Anything already checked on this device today joins the shared list.
    checked.forEach((id) => gistSync.queueToggle(todayKey, id, true));
    Object.entries(notes).forEach(([day, dayNotes]) => {
      if (day < todayKey) return;
      Object.entries(dayNotes).forEach(([key, value]) =>
        gistSync.queueNote(day, key, value)
      );
    });
    Object.entries(tasks).forEach(([day, list]) =>
      list.forEach((task) => gistSync.queueTask(day, { action: "add", task }))
    );
    try {
      const result = await gistSync.connect(tokenInput, todayKey);
      const next = gistSync.withPending(todayKey, result.ids);
      setChecked(next);
      saveChecked(todayKey, next);
      const nextNotes = gistSync.notesWithPending(result.notes);
      setNotes(nextNotes);
      gistSync.saveNotes(nextNotes);
      const nextTasks = gistSync.tasksWithPending(result.tasks || {});
      setTasks(nextTasks);
      gistSync.saveTasks(nextTasks);
      applyRemoteRoutine(result.routine);
      setTokenInput("");
      setSyncPanelOpen(false);
      setSyncStatus("synced");
    } catch (err) {
      gistSync.disconnect();
      setSyncStatus("off");
      setSyncMessage(
        err.kind === "auth"
          ? "That token didn't work. Check that it has the gist scope."
          : err.message
      );
    }
  }

  function handleDisconnect() {
    gistSync.disconnect();
    setSyncStatus("off");
    setSyncMessage("");
    setSyncPanelOpen(false);
  }

  const syncLabel = {
    off: "sync: off",
    syncing: "syncing…",
    synced: "✓ synced",
    offline: "offline · saved here",
    error: "sync problem",
  }[syncStatus];

  const week = useMemo(() => buildWeek(routine), [routine]);
  const todayDate = dateFromKey(todayKey);
  const todayIndex = todayDate.getDay();
  const today = week[todayIndex];
  const isPeeking = peekIndex !== null && peekIndex !== todayIndex;
  const day = isPeeking ? week[peekIndex] : today;
  const routineNotes = routine?.notes;

  // ── Workday card (Work section, today only) ──
  const todayItems = today.sections.flatMap((s) => s.items);
  const todayTimes = useMemo(() => dayTimes(today.sections), [today]);
  const anchorTime = (re) => {
    const hit = todayItems.find((i) => re.test(i.text) && todayTimes.has(i.id));
    return hit ? todayTimes.get(hit.id) : undefined;
  };
  const anchors = { lunch: anchorTime(/lunch/i), dinner: anchorTime(/dinner/i) };
  const workIndex = today.sections.findIndex((s) => /work/i.test(s.title));
  const getAhead =
    workIndex === -1
      ? []
      : today.sections
          .filter((_, i) => i !== workIndex)
          .flatMap((s) => s.items)
          .filter((i) => i.early);
  const nudges = workdayNudges({
    now: nowMin,
    items: todayItems,
    times: todayTimes,
    checked,
    anchors,
  });
  const upNext = todayItems
    .filter((i) => !checked.has(i.id) && todayTimes.has(i.id) && todayTimes.get(i.id) >= nowMin)
    .sort((a, b) => todayTimes.get(a.id) - todayTimes.get(b.id))[0];
  const upNextId = upNext && todayTimes.get(upNext.id) - nowMin <= 120 ? upNext.id : null;
  // Your own quotes if you've set some, otherwise the homepage's.
  const quoteList = routine?.quotes?.length ? routine.quotes : STOIC_QUOTES;
  const [quoteText, quoteAuthor] = splitQuote(quoteFor(quoteList, todayKey));

  // Times are shown 24-hour. The routine may store "1:00"; the day's order
  // says whether that's 01:00 or 13:00.
  const viewTimes = useMemo(() => dayTimes(day.sections), [day]);
  const showTime = (item) =>
    viewTimes.has(item.id) ? formatMinutes(viewTimes.get(item.id)) : item.time || "";
  const editorSections = (routine?.days?.[day.key]?.sections || []).map((s, si) => ({
    ...s,
    items: s.items.map((it, ii) => {
      const id = day.sections[si]?.items[ii]?.id;
      return id && viewTimes.has(id) ? { ...it, time: formatMinutes(viewTimes.get(id)) } : it;
    }),
  }));

  function renderRow(item, key = item.id) {
    const isDone = checked.has(item.id);
    return (
      <li key={key}>
        <button
          type="button"
          role="checkbox"
          aria-checked={isDone}
          className={`${styles.item} ${styles.itemRow} ${isDone ? styles.itemDone : ""}`}
          onClick={() => toggle(item.id)}
        >
          <span
            className={`${styles.checkbox} ${isDone ? styles.checkboxDone : ""}`}
            aria-hidden="true"
          />
          <span className={styles.timeTag}>{showTime(item)}</span>
          <span className={styles.itemText}>
            {item.text}
            {item.id === upNextId && <span className={styles.upNext}>up next</span>}
            {item.outfit === "wear" && todayOutfit && (
              <span className={styles.outfitNote}>{todayOutfit}</span>
            )}
          </span>
        </button>
        {item.outfit === "plan" && (
          <OutfitInput value={tomorrowOutfit} onSave={(value) => saveOutfit(item.id, value)} />
        )}
      </li>
    );
  }

  function saveQuotes() {
    const quotes = quotesDraft
      .split("\n")
      .map((q) => q.trim())
      .filter(Boolean);
    commitRoutine({ ...routine, quotes });
    setQuotesDraft(null);
  }

  const todayOutfit = gistSync.getNote(notes, todayKey, "outfit");
  const tomorrowOutfit = gistSync.getNote(notes, tomorrowKey, "outfit");

  const routineItems = day.sections.flatMap((s) => s.items);
  const allItems = isPeeking ? routineItems : [...routineItems, ...todayTasks];
  const doneCount = isPeeking
    ? 0
    : routineItems.filter((i) => checked.has(i.id)).length +
      todayTasks.filter((t) => t.done).length;

  function sectionIsOpen(section, sectionDone) {
    const key = `${day.key}:${section.title}`;
    if (key in openOverrides) return openOverrides[key];
    // Finished sections fold away on their own (today only).
    return isPeeking || !sectionDone;
  }

  function toggleSection(section, currentlyOpen) {
    const key = `${day.key}:${section.title}`;
    setOpenOverrides((prev) => ({ ...prev, [key]: !currentlyOpen }));
  }

  return (
    <div className={styles.page}>
      <nav className={styles.nav}>
        <Link to="/" className={styles.navBack}>← home</Link>
        <span className={styles.navTitle}>sanctum</span>
        <div className={styles.navRight}>
          <Link to="/journal" className={styles.navLink}>journal</Link>
          <button onClick={onLogout} className={styles.navLink}>logout</button>
        </div>
      </nav>

      <main className={styles.main}>
        {/* Kept mounted at all times so a sync re-render while the file picker
            is open can't drop the chosen file. */}
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json,.local"
          onChange={handleImport}
          hidden
        />
        <div className={styles.header}>
          <div>
            <p className={styles.eyebrow}>
              ✦ {isPeeking ? `peeking at ${day.label}` : "schedule"}
            </p>
            <h1 className={styles.heading}>
              {isPeeking ? day.label : formatHeading(todayDate)}
            </h1>
          </div>
          {!isPeeking && allItems.length > 0 && (
            <p className={styles.progress} aria-live="polite">
              {doneCount} / {allItems.length} done
            </p>
          )}
        </div>

        <div className={styles.syncBar}>
          <button
            type="button"
            className={`${styles.syncBtn} ${styles["sync_" + syncStatus]}`}
            onClick={() => setSyncPanelOpen((o) => !o)}
            aria-expanded={syncPanelOpen}
          >
            {syncLabel}
          </button>
          {syncMessage && !syncPanelOpen && (
            <span className={styles.syncMessage}>{syncMessage}</span>
          )}
        </div>

        {syncPanelOpen && (
          <div className={styles.syncPanel}>
            {syncStatus === "off" ? (
              <form onSubmit={handleConnect}>
                <p>
                  Sync checkmarks between your devices through a secret GitHub
                  gist. Paste a token with only the <code>gist</code> scope.
                  It stays in this browser.
                </p>
                <p>
                  <a href={gistSync.TOKEN_URL} target="_blank" rel="noreferrer">
                    create a token on GitHub ↗
                  </a>
                </p>
                <div className={styles.syncForm}>
                  <input
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="ghp_…"
                    autoComplete="off"
                    className={styles.syncInput}
                    aria-label="GitHub token"
                  />
                  <button type="submit" className={styles.syncConnect}>
                    connect
                  </button>
                </div>
                {syncMessage && <p className={styles.syncMessage}>{syncMessage}</p>}
              </form>
            ) : (
              <div>
                <p>
                  Syncing through a secret gist on your GitHub account.
                  {syncMessage ? ` ${syncMessage}` : ""}
                </p>
                <div className={styles.syncForm}>
                  <button type="button" className={styles.syncConnect} onClick={runSync}>
                    sync now
                  </button>
                  {routine && (
                    <button type="button" className={styles.inlineBtn} onClick={downloadBackup}>
                      download routine backup
                    </button>
                  )}
                  <button type="button" className={styles.inlineBtn} onClick={handleDisconnect}>
                    turn off sync on this device
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className={styles.daySwitcher} role="tablist" aria-label="Peek at another day">
          {DAYS.map((d, i) => {
            const active = (isPeeking ? peekIndex : todayIndex) === i;
            return (
              <button
                key={d.key}
                role="tab"
                aria-selected={active}
                className={`${styles.dayBtn} ${active ? styles.dayBtnActive : ""} ${
                  i === todayIndex ? styles.dayBtnToday : ""
                }`}
                onClick={() => {
                  setPeekIndex(i === todayIndex ? null : i);
                  setEditing(false);
                }}
              >
                {d.label.slice(0, 3).toLowerCase()}
              </button>
            );
          })}
        </div>

        {routine && !editing && (
          <p className={styles.peekNote}>
            {isPeeking && (
              <>
                read-only preview ·{" "}
                <button className={styles.inlineBtn} onClick={() => setPeekIndex(null)}>
                  back to today
                </button>{" "}
                ·{" "}
              </>
            )}
            <button className={styles.inlineBtn} onClick={() => setEditing(true)}>
              edit {day.label}
            </button>
          </p>
        )}

        {!routine && (
          <div className={styles.syncPanel}>
            {syncStatus === "syncing" && !firstSyncDone ? (
              <p>loading your routine…</p>
            ) : (
              <>
                <p>
                  Your routine lives in your secret gist, not in the site&apos;s
                  public code.{" "}
                  {gistSync.isConfigured()
                    ? "There isn't one there yet. Import a routine backup file, or start from scratch."
                    : "Turn on sync above to load it on this device, or import a routine backup file here."}
                </p>
                <div className={styles.syncForm} style={{ marginTop: "1.2rem" }}>
                  <button
                    type="button"
                    className={styles.syncConnect}
                    onClick={() => fileInput.current?.click()}
                  >
                    import file
                  </button>
                  <button
                    type="button"
                    className={styles.inlineBtn}
                    onClick={() => {
                      commitRoutine(emptyRoutine());
                      setEditing(true);
                    }}
                  >
                    start from scratch
                  </button>
                </div>
                {importMessage && <p className={styles.syncMessage}>{importMessage}</p>}
              </>
            )}
          </div>
        )}

        {editing && routine && (
          <RoutineEditor
            key={day.key}
            dayLabel={day.label}
            sections={editorSections}
            otherDays={DAYS.filter((d) => d.key !== day.key)}
            onSave={(sections, copyTo) => saveDay(day.key, sections, copyTo)}
            onCancel={() => setEditing(false)}
          />
        )}

        {!editing && !isPeeking && (
          <>
            {leftovers.length > 0 && (
              <section className={styles.section}>
                <div className={styles.sectionHeader} style={{ cursor: "default" }}>
                  <span className={styles.chevron} />
                  <span className={styles.sectionTitle}>🍂 Left over</span>
                  <span className={styles.sectionCount}>{leftovers.length}</span>
                </div>
                <ul className={styles.list}>
                  {leftovers.map((t) => (
                    <li key={t.id} className={`${styles.item} ${styles.leftoverRow}`}>
                      <span className={styles.timeTag}>{formatTaskTime(t.time)}</span>
                      <span className={styles.itemText}>
                        {t.text}
                        <span className={styles.fromTag}>from {shortDay(t.day, todayKey)}</span>
                      </span>
                      <span className={styles.leftoverActions}>
                        <button
                          type="button"
                          className={styles.keepBtn}
                          onClick={() => changeTask(t.day, { action: "move", id: t.id, to: todayKey })}
                        >
                          keep
                        </button>
                        <button
                          type="button"
                          className={styles.inlineBtn}
                          onClick={() => changeTask(t.day, { action: "remove", id: t.id })}
                        >
                          let it go
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className={styles.section}>
              <div className={styles.sectionHeader} style={{ cursor: "default" }}>
                <span className={styles.chevron} />
                <span className={styles.sectionTitle}>📝 Today&apos;s tasks</span>
                {todayTasks.length > 0 && (
                  <span className={styles.sectionCount}>
                    {todayTasks.filter((t) => t.done).length} / {todayTasks.length}
                  </span>
                )}
              </div>
              {todayTasks.length > 0 && (
                <ul className={styles.list}>
                  {todayTasks.map((t) => (
                    <li key={t.id} className={styles.taskLi}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={Boolean(t.done)}
                        className={`${styles.item} ${styles.itemRow} ${t.done ? styles.itemDone : ""}`}
                        onClick={() =>
                          changeTask(todayKey, { action: "done", id: t.id, done: !t.done })
                        }
                      >
                        <span
                          className={`${styles.checkbox} ${t.done ? styles.checkboxDone : ""}`}
                          aria-hidden="true"
                        />
                        <span className={styles.timeTag}>{formatTaskTime(t.time)}</span>
                        <span className={styles.itemText}>
                          {t.text}
                          {t.from && (
                            <span className={styles.fromTag}>from {shortDay(t.from, todayKey)}</span>
                          )}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={styles.taskDelete}
                        aria-label={`Delete ${t.text}`}
                        onClick={() => changeTask(todayKey, { action: "remove", id: t.id })}
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <TaskComposer onAdd={addTask} />
              {tomorrowTasks.length > 0 && (
                <div className={styles.tomorrowList}>
                  <p className={styles.tomorrowLabel}>✦ waiting for tomorrow</p>
                  <ul>
                    {tomorrowTasks.map((t) => (
                      <li key={t.id}>
                        <span>
                          {t.time ? `${formatTaskTime(t.time)} · ` : ""}
                          {t.text}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove ${t.text}`}
                          onClick={() => changeTask(tomorrowKey, { action: "remove", id: t.id })}
                        >
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </>
        )}

        {!editing && day.sections.map((section) => {
          const total = section.items.length;
          const done = isPeeking
            ? 0
            : section.items.filter((i) => checked.has(i.id)).length;
          const sectionDone = !isPeeking && done === total;
          const open = sectionIsOpen(section, sectionDone);

          return (
            <section key={section.title} className={styles.section}>
              <button
                className={styles.sectionHeader}
                onClick={() => toggleSection(section, open)}
                aria-expanded={open}
              >
                <span className={styles.chevron}>{open ? "▾" : "▸"}</span>
                <span className={styles.sectionTitle}>{section.title}</span>
                <span className={styles.sectionCount}>
                  {isPeeking ? `${total} items` : sectionDone ? "✓ done" : `${done} / ${total}`}
                </span>
              </button>

              {open && !isPeeking && today.sections[workIndex] === section && (
                <div className={styles.workCard}>
                  {quotesDraft !== null ? (
                    <div className={styles.quotesEditor}>
                      <label className={styles.quotesLabel} htmlFor="quotes">
                        your quotes, one per line (add &ldquo; -Author&rdquo; at the end
                        if you like). One shows each workday. Clear the box to go back to
                        the homepage quotes.
                      </label>
                      <textarea
                        id="quotes"
                        rows={6}
                        value={quotesDraft}
                        onChange={(e) => setQuotesDraft(e.target.value)}
                        className={styles.quotesInput}
                      />
                      <div className={styles.syncForm}>
                        <button type="button" className={styles.syncConnect} onClick={saveQuotes}>
                          save
                        </button>
                        <button
                          type="button"
                          className={styles.inlineBtn}
                          onClick={() => setQuotesDraft(null)}
                        >
                          cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <blockquote className={styles.workQuote}>
                      <span className={styles.quoteText}>{quoteText}</span>
                      {quoteAuthor && <cite className={styles.quoteAuthor}>{quoteAuthor}</cite>}
                      <button
                        type="button"
                        className={styles.quoteEdit}
                        onClick={() => setQuotesDraft(quoteList.join("\n"))}
                      >
                        edit quotes
                      </button>
                    </blockquote>
                  )}

                  {nudges.length > 0 && (
                    <ul className={styles.nudges} aria-live="polite">
                      {nudges.map((n) => (
                        <li key={n.key}>
                          <span aria-hidden="true">{n.icon}</span> {n.text}
                        </li>
                      ))}
                    </ul>
                  )}

                  {getAhead.length > 0 && (
                    <div className={styles.getAhead}>
                      <p className={styles.getAheadLabel}>
                        ✦ knock out early ·{" "}
                        {getAhead.filter((i) => checked.has(i.id)).length} / {getAhead.length}
                      </p>
                      <ul className={styles.list}>
                        {getAhead.map((item) => renderRow(item, `early-${item.id}`))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {open && (
                <ul className={styles.list}>
                  {section.items.map((item) => {
                    if (isPeeking) {
                      return (
                        <li key={item.id} className={`${styles.item} ${styles.itemPeek}`}>
                          <span className={styles.timeTag}>{showTime(item)}</span>
                          <span className={styles.itemText}>{item.text}</span>
                        </li>
                      );
                    }
                    return renderRow(item);
                  })}
                </ul>
              )}
            </section>
          );
        })}

        {routineNotes &&
          (routineNotes.minimumDay ||
            routineNotes.movementGoal ||
            routineNotes.movementMenu.length > 0) && (
            <footer className={styles.note}>
              {routineNotes.minimumDay && (
                <p className={styles.noteMinimum}>{routineNotes.minimumDay}</p>
              )}
              {routineNotes.movementGoal && (
                <p className={styles.noteLabel}>movement · {routineNotes.movementGoal}</p>
              )}
              <ul className={styles.noteMenu}>
                {routineNotes.movementMenu.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </footer>
          )}
      </main>
    </div>
  );
}

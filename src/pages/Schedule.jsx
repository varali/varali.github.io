import { useState, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import {
  WEEK,
  scheduleFor,
  MOVEMENT_MENU,
  MOVEMENT_GOAL,
  MINIMUM_DAY,
} from "../data/schedule";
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

// ── Page ──────────────────────────────────────────────────────────────

export default function Schedule({ onLogout }) {
  const [todayKey, setTodayKey] = useState(() => dateKey());
  const [checked, setChecked] = useState(() => loadChecked(dateKey()));
  const [peekIndex, setPeekIndex] = useState(null); // null = today
  const [openOverrides, setOpenOverrides] = useState({});

  const todayRef = useRef(todayKey);

  // Roll over at midnight: check on focus, when the tab becomes visible,
  // and once a minute.
  useEffect(() => {
    const check = () => {
      const now = dateKey();
      if (todayRef.current === now) return;
      todayRef.current = now;
      setTodayKey(now);
      setChecked(loadChecked(now));
      setPeekIndex(null);
      setOpenOverrides({});
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    const timer = setInterval(check, 60 * 1000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
    };
  }, []);

  useEffect(() => {
    cleanupOldKeys(todayKey);
  }, [todayKey]);

  function toggle(id) {
    const next = new Set(checked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChecked(next);
    saveChecked(todayKey, next);
  }

  const todayDate = dateFromKey(todayKey);
  const today = scheduleFor(todayDate);
  const todayIndex = todayDate.getDay();
  const isPeeking = peekIndex !== null && peekIndex !== todayIndex;
  const day = isPeeking ? WEEK[peekIndex] : today;

  const allItems = day.sections.flatMap((s) => s.items);
  const doneCount = isPeeking ? 0 : allItems.filter((i) => checked.has(i.id)).length;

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
        <div className={styles.header}>
          <div>
            <p className={styles.eyebrow}>
              ✦ {isPeeking ? `peeking at ${day.label}` : "schedule"}
            </p>
            <h1 className={styles.heading}>
              {isPeeking ? day.label : formatHeading(todayDate)}
            </h1>
          </div>
          {!isPeeking && (
            <p className={styles.progress} aria-live="polite">
              {doneCount} / {allItems.length} done
            </p>
          )}
        </div>

        <div className={styles.daySwitcher} role="tablist" aria-label="Peek at another day">
          {WEEK.map((d, i) => {
            const active = (isPeeking ? peekIndex : todayIndex) === i;
            return (
              <button
                key={d.key}
                role="tab"
                aria-selected={active}
                className={`${styles.dayBtn} ${active ? styles.dayBtnActive : ""} ${
                  i === todayIndex ? styles.dayBtnToday : ""
                }`}
                onClick={() => setPeekIndex(i === todayIndex ? null : i)}
              >
                {d.label.slice(0, 3).toLowerCase()}
              </button>
            );
          })}
        </div>

        {isPeeking && (
          <p className={styles.peekNote}>
            read-only preview ·{" "}
            <button className={styles.inlineBtn} onClick={() => setPeekIndex(null)}>
              back to today
            </button>
          </p>
        )}

        {day.sections.map((section) => {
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

              {open && (
                <ul className={styles.list}>
                  {section.items.map((item) => {
                    const isDone = checked.has(item.id);
                    if (isPeeking) {
                      return (
                        <li key={item.id} className={`${styles.item} ${styles.itemPeek}`}>
                          <span className={styles.timeTag}>{item.time || ""}</span>
                          <span className={styles.itemText}>{item.text}</span>
                        </li>
                      );
                    }
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isDone}
                          className={`${styles.item} ${styles.itemRow} ${
                            isDone ? styles.itemDone : ""
                          }`}
                          onClick={() => toggle(item.id)}
                        >
                          <span
                            className={`${styles.checkbox} ${
                              isDone ? styles.checkboxDone : ""
                            }`}
                            aria-hidden="true"
                          />
                          <span className={styles.timeTag}>{item.time || ""}</span>
                          <span className={styles.itemText}>{item.text}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}

        <footer className={styles.note}>
          <p className={styles.noteMinimum}>{MINIMUM_DAY}</p>
          <p className={styles.noteLabel}>movement · {MOVEMENT_GOAL}</p>
          <ul className={styles.noteMenu}>
            {MOVEMENT_MENU.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </footer>
      </main>
    </div>
  );
}

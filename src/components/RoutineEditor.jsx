import { useState } from "react";
import styles from "./RoutineEditor.module.css";

// Edits one day of the routine. Works on a copy; nothing is saved until
// "save" is pressed, and "cancel" throws the changes away.
//
// props:
//   dayLabel   "Wednesday"
//   sections   [{ title, items: [{ text, time?, outfit? }] }] for that day
//   otherDays  [{ key, label }] the other six days, for "also use for"
//   onSave(sections, copyToKeys)
//   onCancel()

const blankItem = () => ({ text: "", time: "" });

function move(list, index, delta) {
  const next = [...list];
  const target = index + delta;
  if (target < 0 || target >= next.length) return list;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export default function RoutineEditor({ dayLabel, sections, otherDays, onSave, onCancel }) {
  const [draft, setDraft] = useState(() =>
    sections.map((s) => ({ ...s, items: s.items.map((i) => ({ time: "", ...i })) }))
  );
  const [copyTo, setCopyTo] = useState([]);

  const updateSection = (si, patch) =>
    setDraft((d) => d.map((s, i) => (i === si ? { ...s, ...patch } : s)));

  const updateItem = (si, ii, patch) =>
    setDraft((d) =>
      d.map((s, i) =>
        i === si ? { ...s, items: s.items.map((it, j) => (j === ii ? { ...it, ...patch } : it)) } : s
      )
    );

  function handleSave() {
    const cleaned = draft
      .map((s) => ({
        title: s.title.trim(),
        items: s.items
          .filter((it) => it.text.trim())
          .map(({ text, time, outfit, early }) => ({
            text: text.trim(),
            ...(time && time.trim() ? { time: time.trim() } : {}),
            ...(outfit ? { outfit } : {}),
            ...(early ? { early: true } : {}),
          })),
      }))
      .filter((s) => s.title || s.items.length);
    onSave(cleaned, copyTo);
  }

  return (
    <div className={styles.editor}>
      <p className={styles.intro}>
        editing <em>{dayLabel}</em>. Leave an item&apos;s text empty to remove it.
        Renaming an item clears today&apos;s checkmark on it. Tap 🌙 on an
        evening item to show it in the workday &ldquo;get ahead&rdquo; list. It
        applies to that item on every day it appears.
      </p>

      {draft.map((section, si) => (
        <div key={si} className={styles.section}>
          <div className={styles.sectionRow}>
            <input
              className={styles.sectionTitle}
              value={section.title}
              placeholder="section title"
              aria-label="Section title"
              onChange={(e) => updateSection(si, { title: e.target.value })}
            />
            <div className={styles.tools}>
              <button type="button" aria-label="Move section up" onClick={() => setDraft((d) => move(d, si, -1))}>↑</button>
              <button type="button" aria-label="Move section down" onClick={() => setDraft((d) => move(d, si, 1))}>↓</button>
              <button
                type="button"
                aria-label="Delete section"
                className={styles.danger}
                onClick={() => setDraft((d) => d.filter((_, i) => i !== si))}
              >
                ✕
              </button>
            </div>
          </div>

          <ul className={styles.items}>
            {section.items.map((item, ii) => (
              <li key={ii} className={styles.itemRow}>
                <input
                  className={styles.time}
                  value={item.time || ""}
                  placeholder="14:00"
                  aria-label="Time"
                  onChange={(e) => updateItem(si, ii, { time: e.target.value })}
                />
                <input
                  className={styles.text}
                  value={item.text}
                  placeholder="✨ new item"
                  aria-label="Item"
                  onChange={(e) => updateItem(si, ii, { text: e.target.value })}
                />
                <div className={styles.tools}>
                  <button
                    type="button"
                    aria-label="Can do early"
                    aria-pressed={Boolean(item.early)}
                    title="can do early (shows in the workday get-ahead list)"
                    className={item.early ? styles.earlyOn : styles.earlyOff}
                    onClick={() => updateItem(si, ii, { early: !item.early })}
                  >
                    🌙
                  </button>
                  <button
                    type="button"
                    aria-label="Move item up"
                    onClick={() => updateSection(si, { items: move(section.items, ii, -1) })}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label="Move item down"
                    onClick={() => updateSection(si, { items: move(section.items, ii, 1) })}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label="Delete item"
                    className={styles.danger}
                    onClick={() => updateSection(si, { items: section.items.filter((_, j) => j !== ii) })}
                  >
                    ✕
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className={styles.add}
            onClick={() => updateSection(si, { items: [...section.items, blankItem()] })}
          >
            + item
          </button>
        </div>
      ))}

      <button
        type="button"
        className={styles.add}
        onClick={() => setDraft((d) => [...d, { title: "", items: [blankItem()] }])}
      >
        + section
      </button>

      <fieldset className={styles.copyTo}>
        <legend>also use this version of {dayLabel} for:</legend>
        {otherDays.map((d) => (
          <label key={d.key}>
            <input
              type="checkbox"
              checked={copyTo.includes(d.key)}
              onChange={(e) =>
                setCopyTo((c) => (e.target.checked ? [...c, d.key] : c.filter((k) => k !== d.key)))
              }
            />
            {d.label.slice(0, 3).toLowerCase()}
          </label>
        ))}
      </fieldset>

      <div className={styles.actions}>
        <button type="button" className={styles.save} onClick={handleSave}>
          save
        </button>
        <button type="button" className={styles.cancel} onClick={onCancel}>
          cancel
        </button>
      </div>
    </div>
  );
}

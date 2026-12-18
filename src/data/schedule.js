// src/data/schedule.js
// Helpers for the daily routine checklist.
//
// The routine itself is NOT in this repo. It lives in a secret GitHub gist
// (see utils/scheduleSync.js) and is edited from the schedule page, so it
// isn't readable in public code.
//
// Routine shape:
//   {
//     version: 1,
//     days: {
//       monday: { sections: [{ title, items: [{ text, time?, outfit? }] }] },
//       ...
//     },
//     notes: { minimumDay, movementGoal, movementMenu: [] },
//     quotes: ["…", …]            // shown one a day in the Work section
//   }
//
// outfit: "plan" shows a text box for tomorrow's outfit; "wear" shows what
// was planned for today. early: true means it can be knocked out during the
// workday, so it also shows in the Work section's "get ahead" list.
//
// Item ids are generated from day + section + text, so checkmarks stay put as
// long as the wording doesn't change.

// Index matches Date.getDay(): 0 = Sunday … 6 = Saturday
export const DAYS = [
  { key: "sunday", label: "Sunday" },
  { key: "monday", label: "Monday" },
  { key: "tuesday", label: "Tuesday" },
  { key: "wednesday", label: "Wednesday" },
  { key: "thursday", label: "Thursday" },
  { key: "friday", label: "Friday" },
  { key: "saturday", label: "Saturday" },
];

export function emptyRoutine() {
  const days = {};
  for (const { key } of DAYS) days[key] = { sections: [] };
  return {
    version: 1,
    days,
    notes: { minimumDay: "", movementGoal: "", movementMenu: [] },
    quotes: [],
  };
}

const str = (v) => (typeof v === "string" ? v : "");

// Clean up anything loaded from storage or an imported file.
export function normalizeRoutine(data) {
  if (!data || typeof data !== "object" || !data.days || typeof data.days !== "object") {
    return null;
  }
  const routine = emptyRoutine();
  for (const { key } of DAYS) {
    const sections = Array.isArray(data.days[key]?.sections) ? data.days[key].sections : [];
    routine.days[key].sections = sections
      .filter((s) => s && typeof s === "object")
      .map((s) => ({
        title: str(s.title),
        items: (Array.isArray(s.items) ? s.items : [])
          .filter((i) => i && str(i.text).trim())
          .map((i) => ({
            text: str(i.text),
            ...(str(i.time) ? { time: str(i.time) } : {}),
            ...(i.outfit === "plan" || i.outfit === "wear" ? { outfit: i.outfit } : {}),
            ...(i.early === true ? { early: true } : {}),
          })),
      }));
  }
  const notes = data.notes && typeof data.notes === "object" ? data.notes : {};
  routine.notes = {
    minimumDay: str(notes.minimumDay),
    movementGoal: str(notes.movementGoal),
    movementMenu: Array.isArray(notes.movementMenu) ? notes.movementMenu.map(str).filter(Boolean) : [],
  };
  routine.quotes = Array.isArray(data.quotes)
    ? data.quotes.map((q) => str(q).trim()).filter(Boolean)
    : [];
  return routine;
}

const slug = (s) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function withIds(dayKey, sections) {
  return sections.map((section) => {
    const seen = {};
    const sectionSlug = slug(section.title);
    return {
      ...section,
      items: section.items.map((it) => {
        const base = `${dayKey}-${sectionSlug}-${slug(it.text)}`;
        seen[base] = (seen[base] || 0) + 1;
        return { ...it, id: seen[base] > 1 ? `${base}-${seen[base]}` : base };
      }),
    };
  });
}

// The week as the page uses it: [{ key, label, sections: [{ title, items: [{ id, … }] }] }]
export function buildWeek(routine) {
  return DAYS.map(({ key, label }) => ({
    key,
    label,
    sections: withIds(key, routine?.days?.[key]?.sections || []),
  }));
}

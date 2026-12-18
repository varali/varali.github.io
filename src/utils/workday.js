// Time helpers for the schedule's workday card.
//
// Routine times are written like a paper planner ("9:00", "1:00", "5:00"),
// without am/pm. Within a day the items are in order, so each time is read as
// the earliest reading (am or pm) that isn't before the previous one.

// "9:00", "9", "9:30am", "2pm", "14:30" -> { h, m, meridiem? } or null
export function parseClock(str) {
  const m = String(str || "")
    .trim()
    .toLowerCase()
    .match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (h > 23 || min > 59) return null;
  const meridiem = m[3] ? m[3][0] : null;
  return { h, m: min, meridiem };
}

function toMinutes({ h, m, meridiem }) {
  let hour = h;
  if (meridiem === "a" && hour === 12) hour = 0;
  if (meridiem === "p" && hour < 12) hour += 12;
  return hour * 60 + m;
}

// Minutes after midnight for every timed item of a day: Map(id -> minutes).
export function dayTimes(sections) {
  const times = new Map();
  let last = 5 * 60; // the day starts around 5am
  for (const section of sections) {
    // A section called evening/night can't be in the morning, even when
    // nothing before it has a time (e.g. a relaxed weekend morning).
    if (/evening|night/i.test(section.title)) last = Math.max(last, 17 * 60);
    else if (/afternoon/i.test(section.title)) last = Math.max(last, 12 * 60);
    for (const item of section.items) {
      const clock = parseClock(item.time);
      if (!clock) continue;
      let minutes;
      if (clock.meridiem || clock.h > 12) {
        minutes = toMinutes(clock);
      } else {
        // "12:30" is noon-ish first, then just after midnight.
        const first = clock.h === 12 ? 12 * 60 + clock.m : clock.h * 60 + clock.m;
        const second = first + 12 * 60;
        minutes = first >= last ? first : second >= last ? second : first;
      }
      times.set(item.id, minutes);
      last = minutes;
    }
  }
  return times;
}

// A one-off task's time, on its own: 1–6 without am/pm means afternoon.
export function taskMinutes(time) {
  const clock = parseClock(time);
  if (!clock) return null;
  if (clock.meridiem || clock.h > 12) return toMinutes(clock);
  const hour = clock.h >= 1 && clock.h <= 6 ? clock.h + 12 : clock.h;
  return hour * 60 + clock.m;
}

// 24-hour, e.g. 07:30, 13:00
export function formatMinutes(minutes) {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// A one-off task's time shown 24-hour; anything unreadable is shown as typed.
export function formatTaskTime(time) {
  if (!time) return "";
  const minutes = taskMinutes(time);
  return minutes == null ? time : formatMinutes(minutes);
}

// "(by lunch)", "(by dinner)", "(by 5:00)" in an item's text -> minutes.
// Lunch and dinner come from the day's own lunch/dinner items when timed.
export function dueTime(text, anchors) {
  const m = String(text).match(/\(by ([^)]+)\)/i);
  if (!m) return null;
  const what = m[1].trim().toLowerCase();
  if (what === "lunch") return anchors.lunch ?? 13 * 60;
  if (what === "dinner") return anchors.dinner ?? 18 * 60;
  return taskMinutes(what);
}

// Same quote all day, a different one each day.
export function quoteFor(quotes, dayKey) {
  if (!quotes?.length) return "";
  let hash = 0;
  for (const ch of dayKey) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return quotes[hash % quotes.length];
}

export function minutesNow(date = new Date()) {
  return date.getHours() * 60 + date.getMinutes();
}

// Gentle reminders for right now. Returns [{ key, icon, text }].
export function workdayNudges({ now, items, times, checked, anchors }) {
  const nudges = [];

  // Items with a "(by …)" deadline coming up in the next hour, or
  // missed within the last hour.
  for (const item of items) {
    if (checked.has(item.id)) continue;
    const due = dueTime(item.text, anchors);
    if (due == null) continue;
    const label = item.text.replace(/\s*\(by [^)]+\)/i, "");
    if (due >= now && due - now <= 60) {
      nudges.push({
        key: `due-${item.id}`,
        icon: "⏳",
        text: `${label}: due ${due - now <= 5 ? "now" : `in ${inWords(due - now)}`}`,
      });
    } else if (due < now && now - due <= 60) {
      nudges.push({ key: `due-${item.id}`, icon: "⏳", text: `${label}: was due at ${formatMinutes(due)}` });
    }
  }

  // The next timed item, if it starts within 30 minutes.
  const next = items
    .filter((i) => !checked.has(i.id) && times.has(i.id) && times.get(i.id) >= now)
    .sort((a, b) => times.get(a.id) - times.get(b.id))[0];
  if (next && times.get(next.id) - now <= 30) {
    const mins = times.get(next.id) - now;
    nudges.push({
      key: `next-${next.id}`,
      icon: "⏰",
      text: `${next.text} ${mins <= 1 ? "now" : `in ${inWords(mins)}`}`,
    });
  }

  // A mid-afternoon stretch, when the slump usually hits.
  if (now >= 14 * 60 + 30 && now < 15 * 60 + 30) {
    nudges.push({ key: "stretch", icon: "🧍", text: "stand up, stretch, refill your water" });
  }

  return nudges;
}

function inWords(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

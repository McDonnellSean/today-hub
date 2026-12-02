// Today Hub — Sean's day in one place.
// Plain JS, no build step. All state lives in localStorage under one key;
// the Today timeline is generated per-date from a weekday template the
// first time that date is opened, then Sean's edits/check-offs persist.
"use strict";

const STORE_KEY = "todayHub.v1";

/* ---------- date helpers ---------- */
function pad(n) { return String(n).padStart(2, "0"); }
function dateKey(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
function todayKey() { return dateKey(new Date()); }
function fmtTime(t) { // "17:30" -> "5:30pm"
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  const ap = h >= 12 ? "pm" : "am";
  const hr = h % 12 === 0 ? 12 : h % 12;
  return m ? hr + ":" + pad(m) + ap : hr + ap;
}
function prettyDate(d) {
  return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}
let uidCounter = Date.now();
function uid() { return "id" + (++uidCounter).toString(36); }

/* ---------- seeded / default state ---------- */
// Gym rotation for non-coaching weekdays (Tue / Thu / Fri).
const GYM_PLAN = {
  2: "Push — Chest & Triceps",
  4: "Pull — Back & Biceps",
  5: "Legs & Shoulders",
};
const DRILL_COLLECTIONS = [
  { name: "U9 Shooting", note: "Saved collection" },
  { name: "U9 Passing", note: "Saved collection" },
  { name: "U9 Dribbling", note: "Saved collection" },
  { name: "U9 Defending", note: "Saved collection" },
  { name: "U9 Transitions", note: "Saved collection" },
];
const PRACTICE_THEMES = ["Shooting", "Passing", "Dribbling", "Defending", "Transitions", "First touch", "Small-sided games"];
// Standing events (also shown on Week when they fall in the visible week).
const SEEDED_EVENTS = [
  { id: "evt-nordic", date: "2026-12-05", time: "10:30am", title: "Nordic Soccer U9 scrimmage / friendly", place: "LA Galaxy Sports Complex, Carson" },
  { id: "evt-tryout-1", date: "2026-12-07", time: "Evening", title: "Beach FC U6–U9 tryouts — El Segundo U9 session", place: "El Segundo High School" },
  { id: "evt-tryout-2", date: "2026-12-08", time: "Evening", title: "Beach FC U6–U9 tryouts — El Segundo U9 session", place: "El Segundo High School" },
];

function defaultState() {
  return {
    timelines: {}, // dateKey -> [ {id,time,end,title,detail,type,done} ]
    reminders: [
      { id: uid(), text: "Reply to anyone I've read but not answered", done: false },
    ],
    gamesByDate: {}, // dateKey -> [ {id,text,done} ]
    life: {
      tonightPlan: "",
      dateIdeas: [
        { id: uid(), text: "Plan the next date with Hayley while she's in town", done: false },
      ],
      windDown: [
        { id: uid(), text: "Read", done: false },
        { id: uid(), text: "Pastel drawing", done: false },
        { id: uid(), text: "Nintendo Switch 2", done: false },
        { id: uid(), text: "Music on Spotify", done: false },
        { id: uid(), text: "Call Hayley to debrief the day", done: false },
      ],
    },
    coaching: { theme: "Passing", planNote: "" },
    events: SEEDED_EVENTS.slice(),
    runLog: [],   // {id, date, detail}
    sleepLog: [], // {id, text}
    workoutNote: "",
    money: {
      period: "", income: "", payday: "", budgetStatus: "",
      hayleyTotal: 0, italyTotal: 0,
    },
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const base = defaultState();
      return Object.assign(base, parsed, {
        life: Object.assign(base.life, parsed.life || {}),
        money: Object.assign(base.money, parsed.money || {}),
        coaching: Object.assign(base.coaching, parsed.coaching || {}),
      });
    }
  } catch (e) { /* corrupted storage -> fall back to defaults */ }
  return defaultState();
}
let state = loadState();
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }

/* ---------- timeline templates per day type ---------- */
function templateFor(date) {
  const dow = date.getDay(); // 0 Sun … 6 Sat
  const items = [];
  const add = (time, end, title, detail, type) =>
    items.push({ id: uid(), time, end: end || "", title, detail: detail || "", type, done: false });

  if (dow === 0 || dow === 6) {
    // Weekend: lighter template, no work block.
    add("09:00", "", "Breakfast", "Meal 1 of 3", "meal");
    add("13:00", "", "Lunch", "Meal 2 of 3", "meal");
    add("19:00", "", "Dinner", "Meal 3 of 3", "meal");
    add("20:00", "", "Tonight", "", "tonight");
    return items;
  }
  // Weekday (Mon–Fri): work 8–5 remote, 3 meals.
  add("07:30", "", "Breakfast", "Meal 1 of 3", "meal");
  add("08:00", "17:00", "Work", "Remote · Satwic / City of LA Housing", "work");
  add("12:30", "", "Lunch", "Meal 2 of 3 — step away from the desk", "meal");
  if (dow === 1 || dow === 3) {
    add("17:30", "19:00", "Coaching — Beach FC BU09 practice", "El Segundo · then call Hayley to debrief", "coaching");
    add("19:30", "", "Dinner", "Meal 3 of 3", "meal");
    add("20:15", "", "Gym (optional, light)", "Only if energy allows after practice", "gym");
  } else {
    add("17:45", "19:00", "Gym — " + (GYM_PLAN[dow] || "Full body"), "After work", "gym");
    add("19:30", "", "Dinner", "Meal 3 of 3", "meal");
  }
  add("20:30", "", "Tonight", "", "tonight");
  return items;
}

function timelineFor(key) {
  if (!state.timelines[key]) {
    const [y, m, d] = key.split("-").map(Number);
    state.timelines[key] = templateFor(new Date(y, m - 1, d));
    save();
  }
  return state.timelines[key].slice().sort((a, b) => a.time.localeCompare(b.time));
}

/* ---------- tiny DOM helpers ---------- */
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function esc(s) { return String(s == null ? "" : s); }

/* ---------- TODAY ---------- */
function renderToday() {
  const now = new Date();
  document.getElementById("headerDate").textContent = "Hi Sean · " + prettyDate(now);
  document.getElementById("todayHeading").textContent = prettyDate(now);

  // Reminders
  const rList = document.getElementById("remindersList");
  rList.innerHTML = "";
  state.reminders.forEach((r) => rList.appendChild(checkRow(r, () => renderToday())));

  // Hour-by-hour timeline
  const tl = document.getElementById("timeline");
  tl.innerHTML = "";
  timelineFor(todayKey()).forEach((item) => {
    const row = el("div", "tl-item type-" + item.type + (item.done ? " is-done" : ""));
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.checked = item.done;
    cb.addEventListener("change", () => { item.done = cb.checked; save(); renderToday(); renderHealth(); });
    const body = el("div", "tl-body");
    const when = item.end ? fmtTime(item.time) + " – " + fmtTime(item.end) : fmtTime(item.time);
    body.appendChild(el("div", "tl-time", when));
    // The Tonight row mirrors the Life tab's tonight plan.
    const title = item.type === "tonight" && state.life.tonightPlan
      ? "Tonight — " + state.life.tonightPlan : item.title;
    body.appendChild(el("div", "tl-title", title));
    if (item.detail) body.appendChild(el("div", "tl-detail", item.detail));
    body.title = "Tap to edit";
    body.addEventListener("click", () => editTimelineItem(item));
    const del = el("button", "del-btn", "×");
    del.setAttribute("aria-label", "Delete");
    del.addEventListener("click", () => {
      const items = state.timelines[todayKey()];
      state.timelines[todayKey()] = items.filter((i) => i.id !== item.id);
      save(); renderToday(); renderHealth();
    });
    row.appendChild(cb); row.appendChild(body); row.appendChild(del);
    tl.appendChild(row);
  });

  // Games today (seeded / hand-entered for v1 — no live feed yet)
  const gList = document.getElementById("gamesList");
  gList.innerHTML = "";
  const games = state.gamesByDate[todayKey()] || [];
  if (!games.length) gList.appendChild(el("li", "", "No games entered for today."));
  games.forEach((g) => gList.appendChild(checkRow(g, () => renderToday(), () => {
    state.gamesByDate[todayKey()] = games.filter((x) => x.id !== g.id); save();
  })));

  // Tonight (from Life)
  document.getElementById("tonightPlan").textContent =
    state.life.tonightPlan || "Nothing planned yet — set tonight's plan in the Life tab.";
}

function editTimelineItem(item) {
  const time = prompt("Time (24h, e.g. 17:30)", item.time);
  if (time === null) return;
  const title = prompt("Title", item.title);
  if (title === null) return;
  const detail = prompt("Detail (optional)", item.detail || "");
  if (detail === null) return;
  item.time = time.trim() || item.time;
  item.title = title.trim() || item.title;
  item.detail = detail.trim();
  save(); renderToday(); renderHealth();
}

// One reusable check-off row: checkbox + tappable text (edit) + delete.
function checkRow(item, rerender, onDelete) {
  const li = el("li");
  const cb = document.createElement("input");
  cb.type = "checkbox"; cb.checked = !!item.done;
  cb.addEventListener("change", () => { item.done = cb.checked; save(); rerender(); });
  const span = el("span", "item-text" + (item.done ? " done" : ""), item.text);
  span.title = "Tap to edit";
  span.addEventListener("click", () => {
    const next = prompt("Edit", item.text);
    if (next !== null && next.trim()) { item.text = next.trim(); save(); rerender(); }
  });
  li.appendChild(cb); li.appendChild(span);
  if (onDelete) {
    const del = el("button", "del-btn", "×");
    del.addEventListener("click", () => { onDelete(); rerender(); });
    li.appendChild(del);
  }
  return li;
}

/* ---------- WEEK ---------- */
function daySummary(date) {
  const dow = date.getDay();
  if (dow === 1 || dow === 3) return "Work 8–5 · Practice 5:30–7pm";
  if (dow === 2 || dow === 4 || dow === 5) return "Work 8–5 · Gym after work (" + (GYM_PLAN[dow] || "Full body") + ")";
  return dow === 6 ? "Weekend — flexible, time with Hayley" : "Weekend — rest, reset for the week";
}
function renderWeek() {
  const now = new Date();
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7)); // back to Monday
  const wrap = document.getElementById("weekList");
  wrap.innerHTML = "";
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const key = dateKey(d);
    const card = el("div", "week-day" + (key === todayKey() ? " is-today" : ""));
    const head = el("div", "week-day-head");
    head.appendChild(el("span", "", d.toLocaleDateString("en-US", { weekday: "long" })));
    head.appendChild(el("span", "date", d.toLocaleDateString("en-US", { month: "short", day: "numeric" })));
    card.appendChild(head);
    card.appendChild(el("p", "", daySummary(d)));
    state.events.filter((e) => e.date === key).forEach((e) => {
      card.appendChild(el("p", "event-line", e.time + " · " + e.title + (e.place ? " — " + e.place : "")));
    });
    wrap.appendChild(card);
  }
  const evList = document.getElementById("weekEvents");
  evList.innerHTML = "";
  const upcoming = state.events.slice().sort((a, b) => a.date.localeCompare(b.date));
  if (!upcoming.length) evList.appendChild(el("li", "", "Nothing coming up."));
  upcoming.forEach((e) => {
    const li = el("li");
    li.appendChild(el("span", "when", e.date + " · " + e.time + " — "));
    li.appendChild(document.createTextNode(e.title + (e.place ? " (" + e.place + ")" : "")));
    evList.appendChild(li);
  });
}

/* ---------- COACHING ---------- */
function renderCoaching() {
  const sel = document.getElementById("themeSelect");
  sel.innerHTML = "";
  PRACTICE_THEMES.forEach((t) => {
    const opt = el("option", "", t);
    opt.value = t;
    if (t === state.coaching.theme) opt.selected = true;
    sel.appendChild(opt);
  });
  document.getElementById("planNote").value = state.coaching.planNote || "";
  const dow = new Date().getDay();
  document.getElementById("nextPracticeWhen").textContent =
    (dow === 1 || dow === 3) ? "Today · 5:30–7:00pm — practice day" : "Mon / Wed · 5:30–7:00pm";

  const list = document.getElementById("coachingEvents");
  list.innerHTML = "";
  state.events.forEach((e) => {
    const li = el("li");
    li.appendChild(el("span", "when", e.date + " · " + e.time + " — "));
    li.appendChild(document.createTextNode(e.title + (e.place ? " · " + e.place : "")));
    list.appendChild(li);
  });

  const grid = document.getElementById("drillCollections");
  grid.innerHTML = "";
  DRILL_COLLECTIONS.forEach((c) => {
    const card = el("div", "drill-card", c.name);
    card.appendChild(el("span", "", c.note));
    grid.appendChild(card);
  });
}

/* ---------- HEALTH ---------- */
function renderHealth() {
  // Meals are the same objects as Today's timeline meal rows -> fully synced.
  const meals = timelineFor(todayKey()).filter((i) => i.type === "meal");
  const list = document.getElementById("healthMeals");
  list.innerHTML = "";
  meals.forEach((m) => {
    const li = el("li");
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.checked = m.done;
    cb.addEventListener("change", () => { m.done = cb.checked; save(); renderHealth(); renderToday(); });
    li.appendChild(cb);
    li.appendChild(el("span", "item-text" + (m.done ? " done" : ""), fmtTime(m.time) + " · " + m.title));
    list.appendChild(li);
  });
  const doneCount = meals.filter((m) => m.done).length;
  document.getElementById("mealCount").textContent = doneCount + " / " + meals.length + " done";

  const dow = new Date().getDay();
  let workout = "Rest day";
  if (dow === 1 || dow === 3) workout = "Coaching night — practice 5:30–7pm counts as the workout";
  else if (GYM_PLAN[dow]) workout = "Gym — " + GYM_PLAN[dow];
  else if (dow === 0 || dow === 6) workout = "Weekend — optional run / sprints";
  document.getElementById("workoutToday").textContent = workout;
  document.getElementById("workoutNote").value = state.workoutNote || "";

  const runs = document.getElementById("runLog");
  runs.innerHTML = "";
  if (!state.runLog.length) runs.appendChild(el("li", "", "No runs logged yet."));
  state.runLog.slice().reverse().forEach((r) => {
    const li = el("li");
    li.appendChild(el("span", "when", r.date + " — "));
    li.appendChild(document.createTextNode(r.detail));
    runs.appendChild(li);
  });

  const sleeps = document.getElementById("sleepLog");
  sleeps.innerHTML = "";
  if (!state.sleepLog.length) sleeps.appendChild(el("li", "", "No sleep logged yet."));
  state.sleepLog.slice().reverse().forEach((s) => sleeps.appendChild(el("li", "", s.text)));
}

/* ---------- MONEY ---------- */
function renderMoney() {
  document.getElementById("moneyPeriod").value = state.money.period || "";
  document.getElementById("moneyIncome").value = state.money.income || "";
  document.getElementById("moneyPayday").value = state.money.payday || "";
  document.getElementById("moneyBudgetStatus").value = state.money.budgetStatus || "";
  document.getElementById("hayleyTotal").textContent = "$" + state.money.hayleyTotal;
  document.getElementById("italyTotal").textContent = "$" + state.money.italyTotal;
}

/* ---------- LIFE ---------- */
function renderLife() {
  document.getElementById("lifeTonight").value = state.life.tonightPlan || "";
  const ideas = document.getElementById("dateIdeas");
  ideas.innerHTML = "";
  state.life.dateIdeas.forEach((d) => ideas.appendChild(checkRow(d, () => renderLife(), () => {
    state.life.dateIdeas = state.life.dateIdeas.filter((x) => x.id !== d.id); save();
  })));
  const wind = document.getElementById("windDown");
  wind.innerHTML = "";
  state.life.windDown.forEach((w) => wind.appendChild(checkRow(w, () => renderLife(), () => {
    state.life.windDown = state.life.windDown.filter((x) => x.id !== w.id); save();
  })));
}

function renderAll() { renderToday(); renderWeek(); renderCoaching(); renderHealth(); renderMoney(); renderLife(); }

/* ---------- tabs ---------- */
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
    document.querySelectorAll(".tab-page").forEach((p) => { p.hidden = p.id !== "page-" + btn.dataset.tab; });
    window.scrollTo(0, 0);
  });
});

/* ---------- forms & inputs (all save to localStorage) ---------- */
function bindAddForm(formId, inputId, onAdd) {
  document.getElementById(formId).addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById(inputId);
    const v = input.value.trim();
    if (!v) return;
    onAdd(v);
    input.value = "";
    save(); renderAll();
  });
}
bindAddForm("reminderForm", "reminderInput", (v) => state.reminders.push({ id: uid(), text: v, done: false }));
bindAddForm("gameForm", "gameInput", (v) => {
  const k = todayKey();
  (state.gamesByDate[k] = state.gamesByDate[k] || []).push({ id: uid(), text: v, done: false });
});
bindAddForm("dateForm", "dateInput", (v) => state.life.dateIdeas.push({ id: uid(), text: v, done: false }));
bindAddForm("windForm", "windInput", (v) => state.life.windDown.push({ id: uid(), text: v, done: false }));
bindAddForm("runForm", "runDetail", (v) => {
  const d = document.getElementById("runDate").value || todayKey();
  state.runLog.push({ id: uid(), date: d, detail: v });
});
bindAddForm("sleepForm", "sleepDetail", (v) => state.sleepLog.push({ id: uid(), text: v }));

document.getElementById("timelineAddForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const time = document.getElementById("tlTime").value;
  const title = document.getElementById("tlTitle").value.trim();
  if (!time || !title) return;
  const k = todayKey();
  timelineFor(k); // ensure today's instance exists
  state.timelines[k].push({
    id: uid(), time,
    end: document.getElementById("tlEnd").value || "",
    title, detail: document.getElementById("tlDetail").value.trim(), type: "custom", done: false,
  });
  e.target.reset();
  save(); renderAll();
});

document.getElementById("themeSelect").addEventListener("change", (e) => { state.coaching.theme = e.target.value; save(); });
document.getElementById("planNote").addEventListener("input", (e) => { state.coaching.planNote = e.target.value; save(); });
document.getElementById("workoutNote").addEventListener("input", (e) => { state.workoutNote = e.target.value; save(); });
document.getElementById("lifeTonight").addEventListener("input", (e) => { state.life.tonightPlan = e.target.value; save(); renderToday(); });

[["moneyPeriod", "period"], ["moneyIncome", "income"], ["moneyPayday", "payday"], ["moneyBudgetStatus", "budgetStatus"]]
  .forEach(([id, key]) => {
    document.getElementById(id).addEventListener("input", (e) => { state.money[key] = e.target.value; save(); });
  });
document.getElementById("hayleyAdd").addEventListener("click", () => { state.money.hayleyTotal += 50; save(); renderMoney(); });
document.getElementById("italyAdd").addEventListener("click", () => { state.money.italyTotal += 50; save(); renderMoney(); });

renderAll();

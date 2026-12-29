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
// v120: one-line ranges — "8am–5pm", "5:30–7pm", "8–11am"
function fmtTimeRange(a, b) {
  const s = fmtTime(a), e = fmtTime(b);
  if (!s || !e) return s || e;
  const sap = s.slice(-2), eap = e.slice(-2);
  return (sap === eap ? s.slice(0, -2) : s) + "–" + e;
}
function prettyDate(d) {
  return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}
let uidCounter = Date.now();
function uid() { return "id" + (++uidCounter).toString(36); }
function fmtClock(ms) { // epoch ms -> "6:42pm"
  return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/* ---------- live games from ESPN (same feeds as First Whistle) ---------- */
const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
const GAMES_CACHE_KEY = "todayHub.gamesCache.v1";
const GAME_COMP = {
  nba: { label: "NBA", sport: "basketball" },
  epl: { label: "Premier League", sport: "soccer" },
  laliga: { label: "La Liga", sport: "soccer" },
  ucl: { label: "Champions League", sport: "soccer" },
};
// Live games for TODAY only, mirrored to localStorage (see loadGamesCache).
// stale = the last refresh failed, so what's shown may be out of date.
let liveGames = loadGamesCache();
let lastGamesFetch = 0;

function loadGamesCache() {
  try {
    const c = JSON.parse(localStorage.getItem(GAMES_CACHE_KEY) || "null");
    if (c && c.dateKey === todayKey() && Array.isArray(c.games)) {
      return { games: c.games, updatedAt: c.updatedAt || null, stale: false };
    }
  } catch (e) { /* no usable cache */ }
  return { games: [], updatedAt: null, stale: false };
}

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

function teamNames(e) {
  const comp = (e.competitions && e.competitions[0]) || {};
  return (comp.competitors || []).map((c) => (c.team && c.team.displayName) || "");
}

// Same shape as First Whistle's toGame, trimmed to what Today Hub renders.
function toLiveGame(e, compKey) {
  const comp = (e.competitions && e.competitions[0]) || {};
  const venue = comp.venue && comp.venue.fullName ? comp.venue.fullName : "";
  const competitors = comp.competitors || [];
  const sport = GAME_COMP[compKey].sport;
  const side = (which) => {
    const c = competitors.find((x) => x.homeAway === which) || {};
    const t = c.team || {};
    const logo = t.logo || (t.id ? "https://a.espncdn.com/i/teamlogos/" + (sport === "basketball" ? "nba" : "soccer") + "/500/" + t.id + ".png" : "");
    return { name: t.shortDisplayName || t.displayName || "", logo };
  };
  const home = side("home");
  const away = side("away");
  const d = new Date(e.date);
  return {
    id: "espn-" + e.id, // dedupe key everywhere (card, timeline, cache)
    eventId: String(e.id),
    date: e.date,
    time: pad(d.getHours()) + ":" + pad(d.getMinutes()), // local "HH:MM", sorts like the timeline
    title: away.name && home.name ? away.name + " vs " + home.name : (e.name || "Game"),
    comp: GAME_COMP[compKey].label,
    compKey,
    venue,
    home,
    away,
    state: (e.status && e.status.type && e.status.type.state) || "pre", // pre | in | post
  };
}

// First Whistle's loadSoccerLeague, except it returns null when both year
// fetches fail so refreshLiveGames can tell "no data" from "no connection".
async function loadSoccerLeague(slug) {
  const year = new Date().getFullYear();
  const byId = new Map();
  let ok = false;
  await Promise.all(
    [year, year + 1].map(async (y) => {
      try {
        const data = await fetchJSON(ESPN + "/soccer/" + slug + "/scoreboard?dates=" + y + "&limit=1000");
        ok = true;
        (data.events || []).forEach((e) => byId.set(e.id, e));
      } catch (err) { /* one year failing should not kill the league */ }
    })
  );
  return ok ? [...byId.values()] : null;
}

// Fetch all four feeds, keep only Sean's teams playing TODAY (local date),
// dedupe by ESPN event id. Failures never throw: cached games stay on
// screen, flagged stale, and the rest of the Today tab is untouched.
async function refreshLiveGames(force) {
  const nowMs = Date.now();
  if (!force && nowMs - lastGamesFetch < 60 * 1000) return; // throttle tab taps
  lastGamesFetch = nowMs;
  const key = todayKey();
  const isToday = (e) => e.date && dateKey(new Date(e.date)) === key;
  const [lakersData, eng, esp, ucl] = await Promise.all([
    fetchJSON(ESPN + "/basketball/nba/teams/13/schedule").catch(() => null),
    loadSoccerLeague("eng.1"),
    loadSoccerLeague("esp.1"),
    loadSoccerLeague("uefa.champions"),
  ]);
  if (!lakersData && !eng && !esp && !ucl) {
    liveGames.stale = true;
    renderToday();
    return;
  }
  const byId = new Map();
  const add = (e, compKey) => {
    if (isToday(e) && !byId.has(String(e.id))) byId.set(String(e.id), toLiveGame(e, compKey));
  };
  if (lakersData) (lakersData.events || []).forEach((e) => add(e, "nba"));
  (eng || []).forEach((e) => { if (teamNames(e).includes("Arsenal")) add(e, "epl"); });
  (esp || []).forEach((e) => { if (teamNames(e).includes("Real Madrid")) add(e, "laliga"); });
  (ucl || []).forEach((e) => {
    const names = teamNames(e);
    if (names.includes("Arsenal") || names.includes("Real Madrid")) add(e, "ucl");
  });
  const games = [...byId.values()].sort((a, b) => a.time.localeCompare(b.time));
  liveGames = { games, updatedAt: Date.now(), stale: false };
  try {
    localStorage.setItem(GAMES_CACHE_KEY, JSON.stringify({ dateKey: key, updatedAt: liveGames.updatedAt, games }));
  } catch (e) { /* storage full/blocked — live games still show for this session */ }
  renderToday();
}

function liveGameRow(g) {
  const li = el("li", "live-game");
  [g.away, g.home].forEach((s) => {
    if (s && s.logo) {
      const img = document.createElement("img");
      img.className = "team-logo";
      img.src = s.logo;
      img.alt = "";
      img.loading = "lazy";
      img.addEventListener("error", () => { img.style.display = "none"; });
      li.appendChild(img);
    }
  });
  const body = el("div", "live-game-body");
  body.appendChild(el("div", "live-game-title", fmtTime(g.time) + " · " + g.title));
  body.appendChild(el("div", "tl-detail", g.comp + (g.venue ? " · " + g.venue : "")));
  li.appendChild(body);
  return li;
}

// v120: compact game line — logos, matchup, time + league + venue, Scores ›
function t2GameRow(g) {
  const li = el("li", "t2-game");
  const logos = el("span", "t2-logos");
  [g.away, g.home].forEach((side) => {
    if (side && side.logo) {
      const img = document.createElement("img");
      img.className = "team-logo"; img.src = side.logo; img.alt = ""; img.loading = "lazy";
      img.addEventListener("error", () => { img.style.display = "none"; });
      logos.appendChild(img);
    }
  });
  li.appendChild(logos);
  const body = el("div", "t2-game-body");
  body.appendChild(el("div", "t2-game-title", g.title));
  const when = g.state === "in" ? "Live" : g.state === "post" ? "Final" : fmtTime(g.time);
  body.appendChild(el("div", "t2-game-sub", when + " · " + g.comp + (g.venue ? " · " + g.venue : "")));
  li.appendChild(body);
  const comp = GAME_COMP[g.compKey];
  if (g.eventId && comp) {
    const a = document.createElement("a");
    a.className = "t2-scores";
    a.href = comp.sport === "basketball"
      ? "https://www.espn.com/nba/game/_/gameId/" + g.eventId
      : "https://www.espn.com/soccer/match/_/gameId/" + g.eventId;
    a.target = "_blank"; a.rel = "noopener";
    a.textContent = "Scores ›";
    a.setAttribute("aria-label", "Scores for " + g.title);
    li.appendChild(a);
  }
  return li;
}

// v120: swipe-left-to-delete for hour-by-hour rows (same feel as reminders)
function t2SwipeDelete(row, content, title, onDelete) {
  row.classList.add("t2-swipe");
  const del = el("button", "t2-del", "Delete");
  del.type = "button";
  del.setAttribute("aria-label", "Delete " + title);
  del.addEventListener("click", () => { if (openSwipeRow === row) openSwipeRow = null; onDelete(); });
  row.appendChild(del);
  row.appendChild(content);
  const OPEN_X = -84;
  let startX = 0, startY = 0, baseX = 0, dx = 0, dragging = false, horizontal = false, suppressClick = false;
  content.addEventListener("click", (e) => {
    if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); return; }
    if (row.classList.contains("is-open") && !e.target.closest(".t2-check")) { e.preventDefault(); e.stopPropagation(); close(); }
  }, true);
  function setX(x, animate) {
    content.style.transition = animate ? "transform .22s ease" : "none";
    content.style.transform = x ? "translateX(" + x + "px)" : "";
  }
  function close() { row.classList.remove("is-open", "is-swiping"); setX(0, true); if (openSwipeRow === row) openSwipeRow = null; }
  content.addEventListener("pointerdown", (e) => {
    startX = e.clientX; startY = e.clientY;
    baseX = row.classList.contains("is-open") ? OPEN_X : 0;
    dx = 0; dragging = true; horizontal = false;
  });
  content.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const mx = e.clientX - startX, my = e.clientY - startY;
    if (!horizontal && Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my)) {
      horizontal = true;
      row.classList.add("is-swiping");
      if (openSwipeRow && openSwipeRow !== row) openSwipeRow.dispatchEvent(new Event("swipe-close"));
    }
    if (horizontal) { dx = Math.max(OPEN_X, Math.min(0, baseX + mx)); setX(dx, false); }
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (!horizontal) return;
    suppressClick = true;
    row.classList.remove("is-swiping");
    if (dx < OPEN_X / 2) { row.classList.add("is-open"); setX(OPEN_X, true); openSwipeRow = row; }
    else close();
  }
  content.addEventListener("pointerup", endDrag);
  content.addEventListener("pointercancel", endDrag);
  row.addEventListener("swipe-close", close);
}

/* ---------- seeded / default state ---------- */
// Gym rotation labels (Tue / Thu / Fri weekdays; Sat/Sun live in the routine).
const GYM_PLAN = {
  2: "Push",
  4: "Pull",
  5: "Legs",
};

/* v64: Sean's science-vetted PPL + Upper/Lower routine (2026-12-03),
   built from his Anytime Fitness Culver City equipment. Keyed by
   weekday (0=Sun). Mon/Wed are coaching/rest — no session.
   v95 (2026-12-06): volume audit v3 + NO supersets anywhere —
   Sean's gym is small, he can't hold two machines at once, so
   every exercise is straight sets. */
const WORKOUT_ROUTINE = {
  2: { name: "Push", exercises: [
    { id: "inc-press", name: "Incline chest press machine (~30°)", sets: 3, reps: "8–12" },
    { id: "sit-press", name: "Sitting chest press machine", sets: 3, reps: "8–12" },
    { id: "pec-deck-push", name: "Pec deck", sets: 2, reps: "12–15" },
    { id: "lat-raise-push", name: "Cable lateral raise", sets: 4, reps: "12–20" },
    { id: "oh-ext", name: "Overhead cable triceps extension", sets: 2, reps: "10–15" },
    { id: "pushdown-push", name: "Tricep pushdown machine", sets: 2, reps: "10–15" },
  ]},
  4: { name: "Pull", exercises: [
    { id: "pulldown-pull", name: "Lat pulldown", sets: 3, reps: "8–12" },
    { id: "tbar", name: "T-bar row", sets: 3, reps: "6–10" },
    { id: "seated-row-pull", name: "Seated row", sets: 2, reps: "10–12" },
    { id: "rev-deck", name: "Reverse pec deck", sets: 3, reps: "15–20" },
    { id: "curl-machine-pull", name: "Bicep curl machine", sets: 3, reps: "10–15" },
    { id: "inc-curl", name: "Incline dumbbell curl", sets: 2, reps: "8–12" },
  ]},
  5: { name: "Legs", exercises: [
    { id: "squat", name: "Back squat, full depth", sets: 3, reps: "5–8", step: 10 },
    { id: "angled-press", name: "Angled leg press", sets: 3, reps: "8–12", step: 10 },
    { id: "leg-ext-legs", name: "Leg extension", sets: 2, reps: "12–15" },
    { id: "ham-curl-legs", name: "Hamstring curl", sets: 3, reps: "10–15" },
    { id: "calf-legs", name: "Pendulum calf raise", sets: 4, reps: "10–15" },
    { id: "cable-crunch", name: "Cable crunch", sets: 2, reps: "12–15" },
  ]},
  6: { name: "Upper", exercises: [
    { id: "smith-inc", name: "Smith incline press (~30°)", sets: 3, reps: "8–12" },
    { id: "seated-row-upper", name: "Seated row", sets: 3, reps: "10–12" },
    { id: "pulldown-upper", name: "Lat pulldown (different grip)", sets: 3, reps: "10–12" },
    { id: "pec-deck-upper", name: "Pec deck", sets: 2, reps: "12–15" },
    { id: "lat-raise-upper", name: "Cable lateral raise", sets: 4, reps: "15–20" },
    { id: "curl-machine-upper", name: "Bicep curl machine", sets: 2, reps: "10–15" },
    { id: "pushdown-upper", name: "Tricep pushdown machine", sets: 3, reps: "10–15" },
  ]},
  0: { name: "Lower", exercises: [
    { id: "rdl", name: "Romanian deadlift", sets: 3, reps: "6–10", step: 10 },
    { id: "split-squat", name: "DB Bulgarian split squat /leg", sets: 3, reps: "8–10" },
    { id: "hip-ext", name: "45° hip extension", sets: 3, reps: "10–15" },
    { id: "ham-curl-lower", name: "Hamstring curl", sets: 2, reps: "10–15" },
    { id: "calf-lower", name: "Pendulum calf raise", sets: 4, reps: "12–20" },
    { id: "cable-crunch-lower", name: "Cable crunch", sets: 2, reps: "12–15" },
    { id: "hip-abd", name: "Hip abduction machine (optional)", sets: 2, reps: "12–20" },
  ]},
};
const DRILL_COLLECTIONS = [
  { name: "U9 Shooting", note: "Saved collection" },
  { name: "U9 Passing", note: "Saved collection" },
  { name: "U9 Dribbling", note: "Saved collection" },
  { name: "U9 Defending", note: "Saved collection" },
  { name: "U9 Transitions", note: "Saved collection" },
];
const PRACTICE_THEMES = ["Shooting", "Passing", "Dribbling", "Defending", "Transitions", "Decision Making", "First touch", "Small-sided games"];
// Standing events (also shown on Week when they fall in the visible week).
const SEEDED_EVENTS = [
  { id: "evt-nordic", date: "2026-12-05", time: "10:30am", title: "Nordic Soccer U9 scrimmage / friendly", place: "LA Galaxy Sports Complex, Carson" },
  { id: "evt-tryout-1", date: "2026-12-07", time: "Evening", title: "Beach FC U6–U9 tryouts — El Segundo U9 session", place: "El Segundo High School" },
  { id: "evt-tryout-2", date: "2026-12-08", time: "Evening", title: "Beach FC U6–U9 tryouts — El Segundo U9 session", place: "El Segundo High School" },
];

function defaultState() {
  return {
    timelines: {}, // dateKey -> [ {id,time,end,title,detail,type,done} ]
    inboxSeen: [], // v42: inbox item ids already merged (or undecryptable) — a reminder deleted in-app must never resurrect from the inbox file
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
    coaching: {
      theme: "Passing", planNote: "",
      // v45: the 90-minute session as blocks (Sean's notes format —
      // a duration, a drill, optional detail lines). Seeded with his
      // "making runs / off the ball" session as the starter template.
      blocks: [
        { id: uid(), mins: 15, name: "Handball game", details: "" },
        { id: uid(), mins: 20, name: "2v1 to 2 gates", details: "Diagonal run\nGive and go\nOverlap\nFree" },
        { id: uid(), mins: 25, name: "3v2 to goal", details: "" },
        { id: uid(), mins: 30, name: "Game", details: "Agility relay race" },
      ],
      plans: null, // v47: [{id, date, theme, blocks, note}] — created by migratePlans
      activePlanId: null,
    },
    events: SEEDED_EVENTS.slice(),
    runLog: [],   // {id, date, detail}
    sleepLog: [], // {id, text}
    proteinGoal: 170, // v50: Sean's daily protein target (g)
    proteinLog: {},   // v50: { "YYYY-MM-DD": { Breakfast: 40, Lunch: 55, ... } }
    planChecks: {},   // v51: { "YYYY-MM-DD": { snack, dessert, dinnerOption } }
    workoutNote: "",
    workoutSets: {},    // v64: { "YYYY-MM-DD": { exerciseId: [true, false, ...] } }
    workoutWeights: {}, // v64: { exerciseId: "135 lb" } — carried forward week to week
    workoutLog: {},     // v96: { "YYYY-MM-DD": { exerciseId: [{w, r} | null, ...] } } — per-set weight + reps
    money: {
      period: "", income: "", payday: "", budgetStatus: "",
      hayleyTotal: 0, italyTotal: 0,
      alloc: { hayley: 50, italy: 50, chase: 150, lafcu: 150 }, // v57: per-period fixed allocations (Sean's budget rules)
      allocInvest: { voo: null, hysa: null, roth: 0 }, // v113: editable investment amounts; null = fall back to the 80/20 default
      invest: { voo: 0, hysa: 0, roth: 0 },                     // v57: lifetime invested totals
      spending: { budget: 200, spent: 0, log: [] },             // v57: spending-money tracker for the period
    },
  };
}

const STORE_BAK_KEY = STORE_KEY + ".bak";
const STORE_CORRUPT_KEY = STORE_KEY + ".corrupt";
function mergeState(parsed) {
  const base = defaultState();
  return Object.assign(base, parsed, {
    life: Object.assign(base.life, parsed.life || {}),
    money: Object.assign(base.money, parsed.money || {}),
    coaching: Object.assign(base.coaching, parsed.coaching || {}),
  });
}
function loadState() {
  // v109: a corrupted main blob no longer means factory defaults — the
  // raw string is quarantined and the last-good backup takes over.
  let raw = null;
  try { raw = localStorage.getItem(STORE_KEY); } catch (e) { /* ignore */ }
  if (raw) {
    try { return mergeState(JSON.parse(raw)); } catch (e) {
      try { localStorage.setItem(STORE_CORRUPT_KEY, raw); } catch (e2) { /* ignore */ }
    }
  }
  try {
    const bak = localStorage.getItem(STORE_BAK_KEY);
    if (bak) return mergeState(JSON.parse(bak));
  } catch (e) { /* backup unreadable too — defaults below */ }
  return defaultState();
}
let state = loadState();
let storageFull = false;
function save() {
  // v47: the builder's working copy (theme / blocks / planNote) is a
  // view onto the active training plan — mirror it back on every save
  // so plan switching never loses edits.
  try {
    const p = (state.coaching.plans || []).find((x) => x.id === state.coaching.activePlanId);
    if (p) { p.theme = state.coaching.theme; p.blocks = state.coaching.blocks; p.note = state.coaching.planNote; }
  } catch (e) { /* no plans yet — migration below creates them */ }
  // v109: rotate the last-good backup (only a blob that still parses is
  // worth keeping), stamp the schema, and never let a full storage
  // quota kill the app mid-interaction.
  try {
    const prev = localStorage.getItem(STORE_KEY);
    if (prev) { try { JSON.parse(prev); localStorage.setItem(STORE_BAK_KEY, prev); } catch (e) { /* prev already corrupt — keep the older backup */ } }
    if (!state.schema) state.schema = 1;
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    storageFull = false;
  } catch (e) {
    // Quota exhausted: keep the app alive on in-memory state rather
    // than crashing mid-interaction. (v111: the export UI Sean didn't
    // want is gone; the automatic safety copy below is the backup.)
    storageFull = true;
  }
}
// v109: prune history that only ever grows — day timelines past 90
// days and dated logs past ~a year. Keeps the single state blob (and
// every save, which re-serializes all of it) from swelling toward the
// localStorage quota. Workout/cardio history inside the window is
// untouched, and "last time" prefills only ever look back days.
(function pruneState() {
  const DAY = 86400000, now = Date.now();
  const cutDay = now - 90 * DAY, cutLog = now - 370 * DAY;
  let changed = false;
  const pruneMap = (obj, cut) => {
    if (!obj) return;
    Object.keys(obj).forEach((k) => {
      const t = Date.parse(k);
      if (!isNaN(t) && t < cut) { delete obj[k]; changed = true; }
    });
  };
  pruneMap(state.timelines, cutDay);
  pruneMap(state.gamesByDate, cutDay);
  pruneMap(state.workoutLog, cutLog);
  pruneMap(state.workoutSets, cutLog);
  pruneMap(state.proteinLog, cutLog);
  pruneMap(state.planChecks, cutLog);
  if (Array.isArray(state.runLog)) {
    const kept = state.runLog.filter((r) => { const t = Date.parse(r.date || ""); return isNaN(t) || t >= cutLog; });
    if (kept.length !== state.runLog.length) { state.runLog = kept; changed = true; }
  }
  if (changed) save();
})();

// Migration (v4): day instances saved before the lock existed carry no
// `locked` flag, so their foundational cards still showed a delete ✕.
// Re-apply the lock to every saved timeline: flag existing foundational
// items (meals, work, coaching, gym — matched against that date's
// template), and for today/future days also restore any foundational
// item that was deleted, so the foundations are always present.
(function migrateFoundationalLocks() {
  const FOUNDATION_TYPES = ["meal", "work", "coaching", "gym"];
  let changed = false;
  Object.keys(state.timelines || {}).forEach((key) => {
    const [y, m, d] = key.split("-").map(Number);
    if (!y || !m || !d) return;
    const template = templateFor(new Date(y, m - 1, d));
    const foundations = template.filter((t) => t.locked);
    const items = state.timelines[key];
    items.forEach((item) => {
      if (item.locked) return;
      const match = foundations.some((t) => t.type === item.type && t.time === item.time)
        || (FOUNDATION_TYPES.includes(item.type) && foundations.some((t) => t.type === item.type && t.title === item.title));
      if (match) { item.locked = true; changed = true; }
    });
    if (key >= todayKey()) {
      foundations.forEach((t) => {
        const present = items.some((i) => i.type === t.type && i.time === t.time)
          || items.some((i) => i.type === t.type && i.title === t.title);
        if (!present) { items.push(Object.assign({}, t, { id: uid() })); changed = true; }
      });
    }
  });
  if (changed) save();
})();

// Migration (v47): the single session plan becomes the first entry in
// the trainings list, dated to the next practice day (today counts).
function nextPracticeKey(fromKey) {
  const d = new Date(fromKey + "T12:00:00");
  for (let i = 0; i < 14; i++) {
    if (d.getDay() === 1 || d.getDay() === 3) return dateKey(d);
    d.setDate(d.getDate() + 1);
  }
  return fromKey;
}
(function migratePlans() {
  if (Array.isArray(state.coaching.plans) && state.coaching.plans.length) return;
  const plan = {
    id: uid(), date: nextPracticeKey(todayKey()),
    theme: state.coaching.theme, blocks: state.coaching.blocks || [],
    note: state.coaching.planNote || "",
  };
  state.coaching.plans = [plan];
  state.coaching.activePlanId = plan.id;
  save();
})();

// v48: one live "current practice". When the active plan's date has
// passed, roll forward automatically — reuse the next upcoming plan
// if one exists, otherwise start a fresh one on the next practice
// day — so the builder always shows the current practice and the
// finished one files itself into Past sessions.
(function ensureCurrentPlan() {
  const plans = state.coaching.plans || [];
  const active = plans.find((p) => p.id === state.coaching.activePlanId);
  if (active && !active.archived && active.date >= todayKey()) return;
  const upcoming = plans.filter((p) => !p.archived && p.date >= todayKey()).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (upcoming) {
    state.coaching.activePlanId = upcoming.id;
    state.coaching.theme = upcoming.theme;
    state.coaching.blocks = upcoming.blocks || [];
    state.coaching.planNote = upcoming.note || "";
  } else {
    const plan = { id: uid(), date: nextPracticeKey(todayKey()), theme: "Passing", blocks: [], note: "" };
    plans.push(plan);
    state.coaching.plans = plans;
    state.coaching.activePlanId = plan.id;
    state.coaching.theme = plan.theme;
    state.coaching.blocks = plan.blocks;
    state.coaching.planNote = "";
  }
  save();
})();

/* ---------- timeline templates per day type ---------- */
function templateFor(date) {
  const dow = date.getDay(); // 0 Sun … 6 Sat
  const items = [];
  // locked = foundational item (the 3 meals, Work, coaching and gym —
  // Sean asked for coaching/gym locked too, 2026-12-01): persisted on the
  // generated day instance, renders with no delete control, the delete
  // path refuses it, and its templated time is not editable. Check-off
  // still works.
  const add = (time, end, title, detail, type, locked) =>
    items.push({ id: uid(), time, end: end || "", title, detail: detail || "", type, done: false, locked: !!locked });

  if (dow === 0 || dow === 6) {
    // Weekend: lighter template, no work block.
    add("09:00", "", "Breakfast", "Meal 1 of 3", "meal", true);
    add("13:00", "", "Lunch", "Meal 2 of 3", "meal", true);
    add("19:00", "", "Dinner", "Meal 3 of 3", "meal", true);
    add("20:00", "", "Tonight", "", "tonight");
    return items;
  }
  // Weekday (Mon–Fri): work 8–5 remote, 3 meals.
  add("07:30", "", "Breakfast", "Meal 1 of 3", "meal", true);
  add("08:00", "17:00", "Work", "Remote · Satwic / City of LA Housing", "work", true);
  add("13:00", "", "Lunch", "Meal 2 of 3 — post-workout", "meal", true); // v117: 1pm, right after the noon gym session (was 12:30)
  if (dow === 1 || dow === 3) {
    add("17:30", "19:00", "Coaching — Beach FC BU09 practice", "El Segundo · then call Hayley to debrief", "coaching", true);
    add("19:30", "", "Dinner", "Meal 3 of 3", "meal", true);
    add("20:15", "", "Gym (optional, light)", "Only if energy allows after practice", "gym", true);
  } else {
    add("17:45", "19:00", "Gym — " + (GYM_PLAN[dow] || "Full body"), "After work", "gym", true);
    add("19:30", "", "Dinner", "Meal 3 of 3", "meal", true);
  }
  add("20:30", "", "Tonight", "", "tonight");
  return items;
}

function timelineFor(key) {
  if (!state.timelines[key]) {
    const [y, m, d] = key.split("-").map(Number);
    const hid = (state.calHidden && state.calHidden[key]) || []; // v121: blocks deleted from the calendar
    state.timelines[key] = templateFor(new Date(y, m - 1, d)).filter((i) => !hid.includes(i.type));
    save();
  }
  return state.timelines[key].slice().sort((a, b) => a.time.localeCompare(b.time));
}

/* v117: meal times live in the template, but days already generated
   on Sean's phone keep their persisted copies — so re-apply the
   template's meal times to every stored day. Locked meal rows are
   check-off only and never hand-edited, so this can't clobber
   anything he set himself. */
(function applyTemplateMealTimes() {
  let changed = false;
  Object.keys(state.timelines || {}).forEach((key) => {
    const parts = key.split("-").map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return;
    const times = {};
    templateFor(new Date(parts[0], parts[1] - 1, parts[2]))
      .filter((i) => i.type === "meal")
      .forEach((i) => { times[i.title] = i.time; });
    (state.timelines[key] || []).forEach((item) => {
      if (item.type === "meal" && item.locked && times[item.title] && item.time !== times[item.title]) {
        item.time = times[item.title];
        changed = true;
      }
    });
  });
  if (changed) save();
})();

/* ---------- tiny DOM helpers ---------- */
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function esc(s) { return String(s == null ? "" : s); }

/* ---------- day-state logic (pure — exercised by a node test) ---------- */
/*__PURE_DAY_LOGIC_START__*/
function timeToMinutes(t) { // "17:30" -> 1050, null when unusable
  if (!t || typeof t !== "string") return null;
  const parts = t.split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1] || 0);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}
function fmtDuration(start, end) { // "08:00","17:00" -> "9h" · "17:45","19:00" -> "1h 15m"
  const a = timeToMinutes(start);
  const b = timeToMinutes(end);
  if (a === null || b === null || b <= a) return "";
  const d = b - a;
  const h = Math.floor(d / 60);
  const m = d % 60;
  if (h && m) return h + "h " + m + "m";
  if (h) return h + "h";
  return m + "m";
}
function humanizeCountdown(diffMins) { // 45 -> "in 45m" · 80 -> "in 1h 20m" · 120 -> "in 2h"
  if (diffMins <= 0) return "now";
  if (diffMins < 60) return "in " + diffMins + "m";
  const h = Math.floor(diffMins / 60);
  const m = diffMins % 60;
  return m ? "in " + h + "h " + m + "m" : "in " + h + "h";
}
// Work out where "now" sits in a sorted day of items.
// current = the item whose explicit start–end window contains now
// (latest start wins if windows overlap); if no window contains now,
// the latest item that has started and hasn't ended. Everything that
// started earlier is "past", everything later is "upcoming".
// Live (read-only ESPN) items take part in now/next but never in progress.
function dayStateFor(items, nowDate) {
  const nowMins = nowDate.getHours() * 60 + nowDate.getMinutes();
  const states = {};
  let windowCurrent = null; // start <= now < end
  let startedCurrent = null; // start <= now, not ended, no containing window
  let next = null;
  items.forEach((item) => {
    // Checked-off items are finished: never current, never next, no NOW chip.
    if (item.done) { states[item.id] = "past"; return; }
    const s = timeToMinutes(item.time);
    if (s === null) { states[item.id] = "upcoming"; return; }
    const e = item.end ? timeToMinutes(item.end) : null;
    const ended = e !== null && nowMins >= e;
    if (s > nowMins) {
      states[item.id] = "upcoming";
      if (!next) next = item;
    } else if (ended) {
      states[item.id] = "past";
    } else if (e !== null) {
      states[item.id] = "started";
      if (!windowCurrent || s >= (timeToMinutes(windowCurrent.time) || 0)) windowCurrent = item;
    } else {
      states[item.id] = "started";
      if (!startedCurrent || s >= (timeToMinutes(startedCurrent.time) || 0)) startedCurrent = item;
    }
  });
  const current = windowCurrent || startedCurrent;
  items.forEach((item) => {
    if (current && item.id === current.id) states[item.id] = "current";
    else if (states[item.id] === "started") states[item.id] = "past";
  });
  const countable = items.filter((i) => !i.live);
  const doneCount = countable.filter((i) => i.done).length;
  return {
    states,
    current,
    next,
    doneCount,
    total: countable.length,
    complete: !current && !next && items.length > 0,
    nowMins,
  };
}
/*__PURE_DAY_LOGIC_END__*/

/* ---------- TODAY ---------- */
let tlEntrancePlayed = false; // entrance animation plays on first render only

/* v100: Hour by Hour meal rows mirror the meal plan — the row says
   what the meal actually is, and tapping it opens that meal's
   recipe in Health. Resolution matches the meal cards exactly
   (per-day swap picks + the dinner option). */
const MEAL_SLOT_BY_TITLE = { Breakfast: "breakfast", Lunch: "lunch", Dinner: "dinner" };
function activePlanMeal(slot) {
  if (typeof PLAN_DATA === "undefined" || !PLAN_DATA || !Array.isArray(PLAN_DATA.meals)) return null;
  const checks = (state.planChecks && state.planChecks[todayKey()]) || {};
  const picks = checks.picks || {};
  const defaults = PLAN_DATA.meals.filter((x) => x.key === slot);
  if (!defaults.length) return null;
  const poolById = new Map();
  defaults.forEach((d) => {
    poolById.set(d.id, d);
    (d.alts || []).forEach((a) => { if (!poolById.has(a.id)) poolById.set(a.id, Object.assign({ key: slot }, a)); });
  });
  let active = poolById.get(picks[slot]) || defaults[0];
  if (slot === "dinner" && !picks[slot] && checks.dinnerOption) {
    active = defaults.find((d) => d.option === checks.dinnerOption) || active;
  }
  return active;
}
const collapsibleOpeners = {}; // v116: bodyId -> open() for the generic collapsibles (filled in at wiring time)

/* v116: deep links into Health — land on the exact section, opened,
   scrolled into view. Used by the command-center Workout / Cardio
   cards and by Hour by Hour gym / cardio rows (same pattern as the
   meal rows' jump to a recipe). */
function openHealthSection(section) {
  if (section === "workout") {
    if (!workoutOpen) {
      workoutOpen = true;
      try { localStorage.setItem("todayHub.workoutOpen", "1"); } catch (e) { /* ignore */ }
      applyWorkoutOpen();
    }
  } else if (section === "cardio") {
    if (typeof collapsibleOpeners !== "undefined" && collapsibleOpeners.cardioBody) collapsibleOpeners.cardioBody();
  } else return;
  gotoTab("health");
  renderHealth();
  setTimeout(() => {
    const card = document.getElementById(section === "workout" ? "workoutCard" : "cardioCard");
    if (card && card.scrollIntoView) card.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 60);
}

function openMealRecipe(slot) {
  const active = activePlanMeal(slot);
  if (!active) return;
  openRecipeId = active.id;
  openSwapSlot = null;
  if (!mealsOpen) {
    mealsOpen = true;
    try { localStorage.setItem("todayHub.mealsOpen", "1"); } catch (e) { /* ignore */ }
    applyMealsOpen();
  }
  gotoTab("health");
  renderHealth();
  setTimeout(() => {
    const card = document.getElementById("mealCard-" + slot);
    if (card && card.scrollIntoView) card.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 60);
}

function renderToday() {
  const now = new Date();
  // v120: date line + greeting header (the big date heading is gone)
  const hr = now.getHours();
  document.getElementById("todayHeading").textContent =
    (hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening") + ", Sean";
  const dateEl = document.getElementById("todayDate");
  if (dateEl) dateEl.textContent = now.toLocaleDateString("en-US", { weekday: "long" }) + " · " +
    now.toLocaleDateString("en-US", { month: "short", day: "numeric" });

  // Reminders
  const rList = document.getElementById("remindersList");
  rList.innerHTML = "";
  const rCount = document.getElementById("remindersCount");
  if (rCount) {
    const open = state.reminders.filter((r) => !r.done).length;
    rCount.textContent = open === 0 ? "all clear" : open + (open === 1 ? " open" : " open");
    // v120: the Reminder quick action carries the open count
    const badge = document.getElementById("qaReminderBadge");
    if (badge) { badge.hidden = open === 0; badge.textContent = String(open); }
  }
  state.reminders.forEach((r) => rList.appendChild(swipeReminderRow(r)));

  // Hour-by-hour timeline: Sean's persisted items merged (at render time
  // only, never saved) with today's live games at their start times.
  // Deduped by ESPN event id, so re-fetches/re-renders can't double up.
  const tl = document.getElementById("timeline");
  tl.innerHTML = "";
  tl.classList.toggle("anim-in", !tlEntrancePlayed); // entrance sweep on first render only
  const baseItems = timelineFor(todayKey());
  const seenIds = new Set(baseItems.map((i) => i.id));
  const gameItems = liveGames.games
    .filter((g) => !seenIds.has(g.id))
    .map((g) => ({
      id: g.id, time: g.time, end: "", title: g.title,
      detail: g.comp + (g.venue ? " · " + g.venue : ""),
      type: "game", done: false, live: true,
    }));
  const tlItems = baseItems.concat(gameItems).sort((a, b) => a.time.localeCompare(b.time));

  // Now-awareness: where are we in the day right now?
  const day = dayStateFor(tlItems, now);
  renderDayStrip(day);
  renderTodayHero(day, tlItems);

  // v120: hour-by-hour is one clean list — time on the left (always one
  // line), title + detail, a › on rows that open something (meals open
  // their recipe, gym/cardio their Health section), a round check on the
  // right. The current item is highlighted; deletable rows swipe left.
  tlItems.forEach((item) => {
    const itemState = day.states[item.id] || "upcoming";
    const row = el("div", "t2-row state-" + itemState + (item.done ? " is-done" : "") + (item.live ? " is-live" : ""));
    const content = el("div", "t2-content");
    const main = el("div", "t2-main");
    main.appendChild(el("span", "t2-time", item.end ? fmtTimeRange(item.time, item.end) : fmtTime(item.time)));
    const text = el("div", "t2-text");
    const title = item.type === "tonight" && state.life.tonightPlan
      ? "Tonight — " + state.life.tonightPlan : item.title;
    text.appendChild(el("div", "t2-title", title));
    const mealSlot = item.type === "meal" ? MEAL_SLOT_BY_TITLE[item.title] : null;
    const planMeal = mealSlot ? activePlanMeal(mealSlot) : null;
    const healthSection = item.type === "gym" ? "workout"
      : (item.type === "cardio" || /^(cardio|run|running)\b/i.test(item.title || "") ? "cardio" : null);
    const detailTxt = planMeal ? planMeal.title
      : (item.detail || (item.type === "tonight" && !state.life.tonightPlan ? "Tap to plan your evening" : ""));
    let open = null, label = "";
    if (!item.live) {
      if (planMeal && item.locked) { open = () => openMealRecipe(mealSlot); label = "See the recipe"; }
      else if (healthSection) { open = () => openHealthSection(healthSection); label = healthSection === "workout" ? "Open workout" : "Open cardio"; }
      else if (!item.locked) {
        label = "Tap to edit";
        open = () => {
          if (item.type === "tonight") {
            openTextEditor("Tonight's plan", state.life.tonightPlan || "", (v) => {
              state.life.tonightPlan = v; save(); renderToday();
            });
          } else editTimelineItem(item);
        };
      }
    }
    const isLink = !!open && label !== "Tap to edit";
    if (detailTxt) text.appendChild(el("div", "t2-detail" + (isLink ? " is-link" : ""), detailTxt));
    main.appendChild(text);
    if (isLink) main.appendChild(el("span", "t2-chev", "›"));
    if (open) {
      main.classList.add("is-tappable");
      main.setAttribute("role", "button");
      main.tabIndex = 0;
      main.setAttribute("aria-label", title + " — " + label);
      main.addEventListener("click", open);
      main.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    }
    content.appendChild(main);
    if (!item.live) {
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.className = "t2-check"; cb.checked = item.done;
      cb.setAttribute("aria-label", "Mark " + title + " done");
      cb.addEventListener("change", () => { item.done = cb.checked; save(); renderToday(); renderHealth(); });
      content.appendChild(cb);
    }
    if (!item.live && !item.locked) {
      // Locked foundational items (meals + Work) can't be deleted.
      t2SwipeDelete(row, content, title, () => {
        const items = state.timelines[todayKey()];
        state.timelines[todayKey()] = items.filter((i) => i.id !== item.id);
        save(); renderToday(); renderHealth();
      });
    } else row.appendChild(content);
    tl.appendChild(row);
  });
  tlEntrancePlayed = true;

  // Games today: live ESPN games first, then Sean's manual entries
  // (manual entries still add / check / edit / delete exactly as before).
  const gList = document.getElementById("gamesList");
  gList.innerHTML = "";
  const manualGames = state.gamesByDate[todayKey()] || [];
  liveGames.games.forEach((g) => gList.appendChild(t2GameRow(g)));
  manualGames.forEach((g) => gList.appendChild(checkRow(g, () => renderToday(), () => {
    state.gamesByDate[todayKey()] = manualGames.filter((x) => x.id !== g.id); save();
  })));
  if (!liveGames.games.length && !manualGames.length) {
    gList.appendChild(el("li", "", "No Lakers, Arsenal or Real Madrid games today."));
  }
  const gameFinished = (g) => {
    if (g.state) return g.state === "post";
    const s = timeToMinutes(g.time); // older cache entries have no state: estimate start + 3h
    return s !== null && Date.now() > new Date().setHours(0, 0, 0, 0) + (s + 180) * 60000;
  };
  const allFinished = liveGames.games.length > 0 && liveGames.games.every(gameFinished);
  const hideGames = !manualGames.length && !!liveGames.updatedAt &&
    (liveGames.games.length === 0 || allFinished);
  document.getElementById("gamesCard").style.display = hideGames ? "none" : "";
  const gStatus = document.getElementById("gamesStatus");
  if (liveGames.stale) {
    gStatus.textContent = liveGames.games.length && liveGames.updatedAt
      ? "Couldn't refresh games — showing the last update from " + fmtClock(liveGames.updatedAt) + "."
      : "Couldn't refresh games right now — check your connection.";
  } else if (liveGames.updatedAt) {
    gStatus.textContent = ""; // v120: no "Updated" line unless something's wrong
  } else {
    gStatus.textContent = "";
  }

}

// The sleek summary strip above the journey rail: Now / Next with a
// humanized countdown, plus the day's check-off progress.

/* v11 Today command center — bright Protocol, expandable (Today only).
   Compact by default: a slim wide bar with a mini Day Score ring
   (Apple-Watch style), Now/Next, and the five system percentages.
   Tap the bar and it expands into the full panel: big ring + the
   Nutrition / Movement / Focus / Recovery / Connection systems grid.
   Light, clean and wide to match the rest of the Today tab. */
let heroOpen = false;

/* v34: dummy data removed at Sean's request — real sleep only.
   SLEEP_DATA starts empty and is filled from sleep.json, a small feed
   Milo publishes each morning from Sean's Apple Health sleep session
   (see the daily sleep-feed job). Until the first real night lands,
   the Sleep rings show "—" and Health shows a no-data state.
   Feed shape: { score, asleepMin, inBedMin, bedTime, asleepTime,
   wakeTime, efficiency, awakenings, awakeMin, deepMin, remMin,
   coreMin, restingHr, avgHr, hrvMs, respRate, spo2, wristTemp,
   nightOf } — vitals may be null and are then hidden. */
let SLEEP_DATA = null;
/* v108: the spend and sleep feeds are sealed to this phone's inbox key —
   same scheme as inbox.json (per-file AES-256-GCM key wrapped with
   RSA-OAEP SHA-256) — because the repo is public. Legacy plaintext
   feeds pass through untouched; a sealed feed with no key on this
   device (or one that fails to open) yields null and the empty state. */
async function decryptFeedJson(data) {
  if (!data || data.enc !== true || !data.ek || !data.iv || !data.ct) return data;
  const priv = await inboxLoadKey();
  if (!priv) return null;
  try {
    const aesRaw = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, priv, b64ToBuf(data.ek));
    const aesKey = await crypto.subtle.importKey("raw", aesRaw, { name: "AES-GCM" }, false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(b64ToBuf(data.iv)) }, aesKey, b64ToBuf(data.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch (e) { return null; }
}
async function loadSleepData() {
  try {
    const res = await fetch("sleep.json?ts=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    const d = await decryptFeedJson(await res.json());
    if (d && typeof d.score === "number") {
      SLEEP_DATA = d;
      renderToday();
      renderHealth();
    }
  } catch (e) { /* no feed yet — empty state stays */ }
}
let sleepOpen = false;
function fmtDur(min) { return Math.floor(min / 60) + "h " + pad(min % 60) + "m"; }

function gotoTab(name) {
  const b = document.querySelector('.tab-btn[data-tab="' + name + '"]');
  if (b) b.click();
}
function scoreColor(p) {
  // Multi-stop grading: red -> orange -> BRIGHT yellow (not brownish)
  // -> yellow-green -> green that keeps deepening all the way to 100,
  // so 75, 85 and 95 are visibly different greens.
  const stops = [
    [0, 4, 85, 48], [35, 28, 95, 50], [50, 50, 100, 50],
    [65, 78, 85, 44], [80, 108, 78, 42], [90, 128, 82, 40], [100, 146, 92, 37],
  ];
  p = Math.max(0, Math.min(100, p));
  for (let i = 1; i < stops.length; i++) {
    if (p <= stops[i][0]) {
      const [p0, h0, s0, l0] = stops[i - 1];
      const [p1, h1, s1, l1] = stops[i];
      const t = (p - p0) / (p1 - p0);
      const h = h0 + (h1 - h0) * t, s = s0 + (s1 - s0) * t, l = l0 + (l1 - l0) * t;
      return "hsl(" + h.toFixed(0) + " " + s.toFixed(0) + "% " + l.toFixed(0) + "%)";
    }
  }
  return "hsl(146 92% 37%)";
}
function sleepColor(p) {
  // v33: Sleep Score gets its own night-theme scale — purples that
  // deepen with the score, instead of the Day Score's red->green.
  // Light lavender at low scores, darkest purple only at 100, so
  // 75 / 86 / 95 are visibly different depths like the green scale.
  const stops = [
    [0, 262, 65, 84], [35, 263, 68, 72], [50, 264, 72, 63],
    [65, 265, 76, 55], [80, 266, 80, 48], [90, 268, 84, 43], [100, 270, 88, 36],
  ];
  p = Math.max(0, Math.min(100, p));
  for (let i = 1; i < stops.length; i++) {
    if (p <= stops[i][0]) {
      const [p0, h0, s0, l0] = stops[i - 1];
      const [p1, h1, s1, l1] = stops[i];
      const t = (p - p0) / (p1 - p0);
      const h = h0 + (h1 - h0) * t, s = s0 + (s1 - s0) * t, l = l0 + (l1 - l0) * t;
      return "hsl(" + h.toFixed(0) + " " + s.toFixed(0) + "% " + l.toFixed(0) + "%)";
    }
  }
  return "hsl(270 88% 36%)";
}
function setSleepRingVars(elm, score) {
  // --sleep-c is the score's depth; --sleep-from is a lighter tint of
  // the same purple, so the filled arc itself reads as a light->dark
  // gradient as it sweeps around the ring.
  elm.style.setProperty("--score-c", sleepColor(score));
  elm.style.setProperty("--sleep-c", sleepColor(score));
  elm.style.setProperty("--sleep-from", sleepColor(Math.max(0, score - 55)));
}
function renderTodayHero(day, tlItems) {
  const hero = document.getElementById("todayHero");
  if (!hero || !day) return;
  hero.innerHTML = "";
  hero.classList.remove("protocol");
  hero.classList.add("systems-hero");
  hero.classList.toggle("is-open", heroOpen);

  const stateOf = (item) => !item ? null : (day.states[item.id] || "upcoming");
  /* v78: systems rebuilt to mirror what the app actually tracks now.
     NUTRITION = protein grams vs goal (Health meals). WORKOUT = today's
     routine set check-offs (coaching nights fall back to the session
     state; rest days score full — rest is part of the plan). CARDIO =
     sessions logged in the last 7 days vs the 2/week target. SLEEP =
     the real Apple Sleep Score (null until data flows, and excluded
     from the Day Score until then). MONEY = spending budget remaining
     this period. Gone: FOCUS (a timeline block, never tracked) and
     CONNECTION (backed the removed Life tab); RECOVERY's made-up
     sleep-log maths is replaced by the real score. */
  const pGoal = state.proteinGoal || 170;
  const pLog = (state.proteinLog && state.proteinLog[todayKey()]) || {};
  const pTotal = Object.values(pLog).reduce((a, g) => a + (Number(g) || 0), 0);

  const routine = WORKOUT_ROUTINE[new Date().getDay()];
  const coachItem = tlItems.find((i) => i.type === "coaching");
  let wPct, wVal;
  if (routine) {
    const totalSets = routine.exercises.reduce((a, e) => a + e.sets, 0);
    const doneMap = (state.workoutSets && state.workoutSets[todayKey()]) || {};
    const doneSets = routine.exercises.reduce((a, e) => a + ((doneMap[e.id] || []).filter(Boolean).length), 0);
    wPct = totalSets ? Math.round(doneSets / totalSets * 100) : 0;
    wVal = routine.name + " · " + doneSets + "/" + totalSets + " sets";
  } else if (coachItem) {
    const cs = stateOf(coachItem);
    wPct = coachItem.done ? 100 : cs === "current" ? 55 : cs === "past" ? 35 : 15;
    wVal = coachItem.done ? "Coaching complete" : "Coaching · 5:30pm";
  } else { wPct = 100; wVal = "Rest day"; }

  const weekStart = new Date(); weekStart.setHours(0, 0, 0, 0); weekStart.setDate(weekStart.getDate() - 6);
  const cardioCount = (state.runLog || []).filter((r) => {
    const d = new Date(r.date + "T12:00:00");
    return d >= weekStart && d <= new Date();
  }).length;

  const sp = moneyScoreSummary(); // v116: Day Score judges Money by the MONTH — full marks while he's under the monthly amount
  const spLeft = Math.max(0, sp.remaining);

  const systems = [
    { key: "nutrition", label: "NUTRITION", pct: Math.min(100, Math.round(pTotal / pGoal * 100)),
      val: pTotal + " / " + pGoal + " g protein", tab: "health" },
    { key: "workout", label: "WORKOUT", pct: wPct, val: wVal, tab: "health" },
    { key: "cardio", label: "CARDIO", pct: Math.min(100, cardioCount * 34),
      val: cardioCount ? cardioCount + " session" + (cardioCount === 1 ? "" : "s") + " this week" : "None this week", tab: "health" },
    { key: "sleep", label: "SLEEP", pct: SLEEP_DATA ? SLEEP_DATA.score : null,
      val: SLEEP_DATA ? "Score " + SLEEP_DATA.score + " · " + fmtDur(SLEEP_DATA.asleepMin) + " asleep" : "No data yet", tab: "health" },
    { key: "money", label: "MONEY", pct: sp.pct,
      val: "$" + Math.round(spLeft) + " of $" + Math.round(sp.budget) + " left" + (sp.monthly ? " this month" : ""), tab: "money" },
  ];
  const scored = systems.filter((s) => typeof s.pct === "number");
  const score = scored.length ? Math.round(scored.reduce((a, s) => a + s.pct, 0) / scored.length) : 0;

  let nowTxt = "A clear day ahead", nextTxt = "";
  if (day.current) {
    nowTxt = "Now · " + day.current.title;
    if (day.next) {
      const s = timeToMinutes(day.next.time);
      nextTxt = "Next · " + day.next.title + " " + fmtTime(day.next.time) + (s === null ? "" : " (" + humanizeCountdown(s - day.nowMins) + ")");
    } else nextTxt = "Last one today";
  } else if (day.complete) { nowTxt = "Day complete"; nextTxt = "Nice work, Sean"; }
  else if (day.next) { nowTxt = "Up first · " + day.next.title; nextTxt = "Starts " + fmtTime(day.next.time); }

  // --- compact bar (always visible, tap to expand/collapse) ---
  // v120: ring + Meals / Workout / Sleep / Money in plain words.
  const bar = el("button", "hero-compact t2-bar");
  bar.type = "button";
  bar.setAttribute("aria-expanded", heroOpen ? "true" : "false");
  bar.setAttribute("aria-label", "Day score " + score + " — tap to " + (heroOpen ? "collapse" : "see details"));
  const ring = el("span", "t2-ring");
  const C = 2 * Math.PI * 22;
  ring.innerHTML = '<svg width="52" height="52" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="22" fill="none" stroke="#ececf2" stroke-width="6"/>' +
    '<circle cx="26" cy="26" r="22" fill="none" stroke="' + scoreColor(score) + '" stroke-width="6" stroke-linecap="round" stroke-dasharray="' +
    (C * score / 100).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 26 26)"/></svg>';
  ring.appendChild(el("b", "", String(score)));
  bar.appendChild(ring);
  const meals = tlItems.filter((i) => i.type === "meal");
  const mealsDone = meals.filter((i) => i.done).length;
  const sysBy = Object.fromEntries(systems.map((x) => [x.key, x]));
  const stats = el("span", "t2-stats");
  [
    ["Meals", mealsDone + "/" + meals.length],
    ["Workout", sysBy.workout.pct + "%"],
    ["Sleep", typeof sysBy.sleep.pct === "number" ? String(sysBy.sleep.pct) : "—"],
    ["Money", sysBy.money.pct + "%"],
  ].forEach(([lab, val], i) => {
    const st = el("span", "t2-stat" + (i === 3 && sysBy.money.pct >= 50 ? " is-good" : ""));
    st.appendChild(el("i", "", lab));
    st.appendChild(el("b", "", val));
    stats.appendChild(st);
  });
  bar.appendChild(stats);
  bar.appendChild(el("span", "hc-chev t2-chev-ico", heroOpen ? "⌄" : "›"));
  hero.appendChild(bar);

  // --- expanded panel ---
  const openSleep = () => {
    // Tapping the Sleep Score ring (or the Recovery card) lands on
    // Health with the full sleep breakdown already expanded.
    sleepOpen = true;
    gotoTab("health");
    renderHealth();
    const c = document.getElementById("sleepCard");
    if (c) c.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const panel = el("div", "hero-expanded");
  panel.hidden = !heroOpen;
  // v27: two stacked rings — Sleep Score on top, Day Score below it.
  // The Sleep ring is its own button, separate from the Recovery card.
  const rings = el("div", "hero-rings");
  const sleepRing = el("button", "hero-ring sleep-big-ring");
  sleepRing.type = "button";
  sleepRing.setAttribute("aria-label", SLEEP_DATA ? "Sleep Score " + SLEEP_DATA.score + " — tap to open the full sleep breakdown in Health" : "No sleep data yet — tap to open Health");
  sleepRing.style.setProperty("--p", SLEEP_DATA ? SLEEP_DATA.score : 0);
  setSleepRingVars(sleepRing, SLEEP_DATA ? SLEEP_DATA.score : 0);
  const si = el("div");
  si.appendChild(el("b", "", SLEEP_DATA ? String(SLEEP_DATA.score) : "—"));
  si.appendChild(el("small", "", "SLEEP SCORE"));
  sleepRing.appendChild(si);
  sleepRing.addEventListener("click", openSleep);
  rings.appendChild(sleepRing);
  const big = el("div", "hero-ring big-ring");
  big.style.setProperty("--p", score);
  big.style.setProperty("--score-c", scoreColor(score));
  const bi = el("div");
  bi.appendChild(el("b", "", String(score)));
  bi.appendChild(el("small", "", "DAY SCORE"));
  big.appendChild(bi);
  rings.appendChild(big);
  panel.appendChild(rings);
  const grid = el("div", "sys-grid");
  systems.forEach((s) => {
    const card = el("button", "sys-card sys-" + s.key);
    card.type = "button";
    // v30: flat minimal row — label + neutral % on the top line,
    // value in plain dark text, hair-thin status bar underneath.
    // The bar is the only colour, on the rings' scale.
    const top = el("span", "sys-top");
    top.appendChild(el("span", "sys-label", s.label));
    top.appendChild(el("span", "sys-pct", typeof s.pct === "number" ? s.pct + "%" : "—"));
    card.appendChild(top);
    card.appendChild(el("span", "sys-val", s.val));
    const barEl = el("span", "sys-bar");
    const fill = el("span", "sys-fill");
    fill.style.width = (typeof s.pct === "number" ? s.pct : 0) + "%";
    fill.style.background = scoreColor(typeof s.pct === "number" ? s.pct : 0);
    barEl.appendChild(fill);
    card.appendChild(barEl);
    card.addEventListener("click", () => {
      // v28: Recovery card is back to its pre-sleep-score behaviour
      // (just jumps to Health). The Sleep Score lives in its ring now;
      // only tapping the ring opens the sleep breakdown.
      // v116: Workout and Cardio deep-link to their exact Health
      // section, opened and scrolled into view.
      if (s.key === "workout") openHealthSection("workout");
      else if (s.key === "cardio") openHealthSection("cardio");
      else if (s.tab) gotoTab(s.tab);
      else scrollToId("timeline");
    });
    grid.appendChild(card);
  });
  panel.appendChild(grid);
  hero.appendChild(panel);

  bar.addEventListener("click", () => {
    heroOpen = !heroOpen;
    panel.hidden = !heroOpen;
    hero.classList.toggle("is-open", heroOpen);
    bar.setAttribute("aria-expanded", heroOpen ? "true" : "false");
    const ch = bar.querySelector(".hc-chev");
    if (ch) ch.textContent = heroOpen ? "⌄" : "›";
    bar.setAttribute("aria-label", "Day score " + score + " — tap to " + (heroOpen ? "collapse" : "see details"));
  });
}

function renderDayStrip(day) {
  // v20: Now strip is just that — "Now · <current item>" and nothing else.
  // No done count (no 5/5 chip), no description ("Last one · wind-down
  // after"), no progress hairline. Checked-off items are excluded from
  // current/next by dayStateFor, so once the current item is checked off
  // it stops being Now; when nothing undone is current or upcoming, the
  // strip hides entirely instead of lingering.
  const strip = document.getElementById("dayStrip");
  if (!strip) return;
  strip.innerHTML = "";
  if (day.complete || (!day.current && !day.next)) {
    strip.style.display = "none";
    return;
  }
  strip.style.display = "";
  const row = el("div", "ds-row");
  row.appendChild(el("span", "ds-dot"));
  const main = day.current ? "Now · " + day.current.title : "Up first · " + day.next.title;
  row.appendChild(el("span", "ds-main", main));
  strip.appendChild(row);
}

function editTimelineItem(item) {
  if (item.locked) return; // foundational items keep their templated time — check-off only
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

/* v25: in-app text editor — a bright bottom sheet in the app's own
   style, replacing Safari's plain prompt() dialog for tap-to-edit. */
let editSheetOnSave = null;
function openTextEditor(title, value, onSave) {
  const sheet = document.getElementById("editSheet");
  if (!sheet) return;
  document.getElementById("editSheetTitle").textContent = title;
  const input = document.getElementById("editSheetInput");
  input.value = value || "";
  editSheetOnSave = onSave;
  sheet.hidden = false;
  // Double rAF so the browser paints the closed state first and the
  // slide-up actually animates instead of jumping / stuttering.
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
  // v25: wait until the sheet has settled before focusing, so the iOS
  // keyboard doesn't open mid-animation (that was the lag/stutter).
  // Place the cursor at the END of the text — do not select/highlight it.
  setTimeout(() => {
    try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
    const end = input.value.length;
    try { input.setSelectionRange(end, end); } catch (e) {}
  }, 300);
}
function closeTextEditor() {
  const sheet = document.getElementById("editSheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  editSheetOnSave = null;
  // Let the close animation finish before hiding, instead of snapping shut.
  setTimeout(() => { sheet.hidden = true; }, 190);
}
(function wireEditSheet() {
  const sheet = document.getElementById("editSheet");
  if (!sheet) return;
  document.getElementById("editSheetSave").addEventListener("click", () => {
    const v = document.getElementById("editSheetInput").value.trim();
    const cb = editSheetOnSave;
    closeTextEditor();
    if (v && cb) cb(v);
  });
  document.getElementById("editSheetCancel").addEventListener("click", closeTextEditor);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeTextEditor(); });
})();

// One reusable check-off row: checkbox + tappable text (edit) + delete.
function checkRow(item, rerender, onDelete) {
  const li = el("li");
  const cb = document.createElement("input");
  cb.type = "checkbox"; cb.checked = !!item.done;
  cb.addEventListener("change", () => { item.done = cb.checked; save(); rerender(); });
  const span = el("span", "item-text" + (item.done ? " done" : ""), item.text);
  span.title = "Tap to edit";
  span.addEventListener("click", () => {
    openTextEditor("Edit", item.text, (v) => { item.text = v; save(); rerender(); });
  });
  li.appendChild(cb); li.appendChild(span);
  if (onDelete) {
    const del = el("button", "del-btn", "×");
    del.addEventListener("click", () => { onDelete(); rerender(); });
    li.appendChild(del);
  }
  return li;
}

// v21: Top reminders — swipe left on a reminder to reveal a Delete
// button (iOS style), tap Delete to remove it. The row content sits on
// an opaque layer above the button; vertical scrolling still works
// (touch-action: pan-y), only a horizontal-dominant drag slides the row.
// Opening one row closes any other open reminder row.
let openSwipeRow = null;
function swipeReminderRow(item) {
  const li = el("li", "swipe-row");
  const del = el("button", "swipe-del", "Delete");
  del.type = "button";
  del.setAttribute("aria-label", "Delete reminder");
  del.addEventListener("click", () => {
    state.reminders = state.reminders.filter((x) => x.id !== item.id);
    openSwipeRow = null;
    save(); renderToday();
  });
  li.appendChild(del);

  const content = el("div", "swipe-content");
  const cb = document.createElement("input");
  cb.type = "checkbox"; cb.checked = !!item.done;
  cb.addEventListener("change", () => { item.done = cb.checked; save(); renderToday(); });
  const span = el("span", "item-text" + (item.done ? " done" : ""), item.text);
  span.title = "Tap to edit";
  span.addEventListener("click", () => {
    if (li.classList.contains("is-open")) { close(); return; } // tap while open just closes
    openTextEditor("Edit reminder", item.text, (v) => { item.text = v; save(); renderToday(); });
  });
  content.appendChild(cb); content.appendChild(span);
  li.appendChild(content);

  const OPEN_X = -84;
  let startX = 0, startY = 0, baseX = 0, dx = 0, dragging = false, horizontal = false, suppressClick = false;
  // The click a swipe gesture fires on release must not edit/toggle/close
  // the row it just opened — swallow exactly that one click, in capture.
  content.addEventListener("click", (e) => {
    if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); }
  }, true);
  function setX(x, animate) {
    content.style.transition = animate ? "transform .22s ease" : "none";
    content.style.transform = "translateX(" + x + "px)";
  }
  function close() { li.classList.remove("is-open", "is-swiping"); setX(0, true); if (openSwipeRow === li) openSwipeRow = null; }
  content.addEventListener("pointerdown", (e) => {
    startX = e.clientX; startY = e.clientY;
    baseX = li.classList.contains("is-open") ? OPEN_X : 0;
    dx = 0; dragging = true; horizontal = false;
  });
  content.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const mx = e.clientX - startX, my = e.clientY - startY;
    if (!horizontal && Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my)) {
      horizontal = true;
      li.classList.add("is-swiping"); // reveals the Delete pill only while swiping/open
      if (openSwipeRow && openSwipeRow !== li) openSwipeRow.dispatchEvent(new Event("swipe-close"));
    }
    if (horizontal) { dx = Math.max(OPEN_X, Math.min(0, baseX + mx)); setX(dx, false); }
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (!horizontal) return;
    suppressClick = true;
    li.classList.remove("is-swiping");
    if (dx < OPEN_X / 2) { li.classList.add("is-open"); setX(OPEN_X, true); openSwipeRow = li; }
    else close();
  }
  content.addEventListener("pointerup", endDrag);
  content.addEventListener("pointercancel", endDrag);
  li.addEventListener("swipe-close", close);
  return li;
}

/* ---------- WEEK ---------- */
/* v37: the day's plan as a ledger of blocks, not a run-on sentence —
   the day's main blocks (Work / Practice / Gym) from the same template
   the Today timeline uses, each with its time range. Weekends have no
   fixed blocks, so they get one "All day" line. No coloured dots. */
function dayBlocks(date) {
  const dow = date.getDay();
  if (dow === 0 || dow === 6) {
    return [{ time: "All day", title: dow === 6 ? "Flexible — time with Hayley" : "Rest · reset for the week" }];
  }
  const titleFor = (item) => {
    if (item.type === "work") return "Work";
    if (item.type === "coaching") return "Practice · Beach FC BU09";
    // gym: "Gym — Push — Chest & Triceps" -> "Gym · Push — Chest & Triceps"
    return item.title.replace("Gym (optional, light)", "Gym · optional, light").replace("Gym — ", "Gym · ");
  };
  return templateFor(date)
    .filter((i) => i.type === "work" || i.type === "coaching" || i.type === "gym")
    .map((i) => ({ time: fmtTime(i.time) + (i.end ? "–" + fmtTime(i.end) : ""), title: titleFor(i) }));
}
/* v38: Week is no longer seven stacked day cards (too text-heavy).
   A slim day strip (MON 1 · TUE 2 · …) sits on top and ONE day's
   ledger shows underneath — today by default, tap any day to swap.
   Same compact-by-default pattern as the command center.
   v39: ranges (Sean's idea) — tap a second day and the view spans
   from the current day to that one, stacking a panel per day in the
   range (e.g. Tue–Thu shows three). Tap any day again to collapse
   back to just that day. weekFromKey holds the range's other end. */
/* v121: Week tab is a calendar — a Week / Month switch, tap any day
   to see its schedule in a sheet, + to add. Everything on a day can
   be swiped away: custom events are deleted, built-in blocks (Work,
   Coaching, Gym, holidays) are hidden for that date only via
   state.calHidden = { "YYYY-MM-DD": ["work", "coaching", ...] }. */
const CAL_KIND = { work: "work", coaching: "coach", gym: "gym", hol: "hol", custom: "custom", coach: "coach" };
let calView = "week";
try { if (localStorage.getItem("todayHub.calView") === "month") calView = "month"; } catch (e) { /* private mode */ }
let calAnchor = new Date();
let calDayKey = null;
let calAddReturnToDay = false;

function nthWeekday(y, m, dow, n) { // n-th weekday of month (n = -1 → last)
  if (n > 0) { const d = new Date(y, m, 1); d.setDate(1 + ((dow - d.getDay() + 7) % 7) + (n - 1) * 7); return d; }
  const d = new Date(y, m + 1, 0); d.setDate(d.getDate() - ((d.getDay() - dow + 7) % 7)); return d;
}
const calHolCache = {};
function holidaysFor(y) {
  if (calHolCache[y]) return calHolCache[y];
  const h = {};
  const put = (d, name, short) => { h[dateKey(d)] = { name, short }; };
  put(new Date(y, 0, 1), "New Year's Day", "New Year");
  put(nthWeekday(y, 0, 1, 3), "Martin Luther King Jr. Day", "MLK Day");
  put(new Date(y, 1, 14), "Valentine's Day", "Valentine's");
  put(nthWeekday(y, 1, 1, 3), "Presidents' Day", "Presidents");
  put(nthWeekday(y, 4, 0, 2), "Mother's Day", "Mother's Day");
  put(nthWeekday(y, 4, 1, -1), "Memorial Day", "Memorial");
  put(nthWeekday(y, 5, 0, 3), "Father's Day", "Father's Day");
  put(new Date(y, 5, 19), "Juneteenth", "Juneteenth");
  put(new Date(y, 6, 4), "Independence Day", "July 4th");
  put(nthWeekday(y, 8, 1, 1), "Labor Day", "Labor Day");
  put(new Date(y, 9, 31), "Halloween", "Halloween");
  put(new Date(y, 10, 11), "Veterans Day", "Veterans");
  put(nthWeekday(y, 10, 4, 4), "Thanksgiving", "Thanksgiving");
  put(new Date(y, 11, 24), "Christmas Eve", "Xmas Eve");
  put(new Date(y, 11, 25), "Christmas", "Xmas");
  put(new Date(y, 11, 31), "New Year's Eve", "NYE");
  calHolCache[y] = h;
  return h;
}
function calHiddenFor(key) { return (state.calHidden && state.calHidden[key]) || []; }
function eventStart(e) { // "HH:MM" for sorting; "" when untimed
  if (e.start) return e.start;
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(e.time || "");
  if (!m) return "";
  let h = Number(m[1]) % 12; if (/pm/i.test(m[3])) h += 12;
  return pad(h) + ":" + (m[2] || "00");
}
/* Everything on one calendar day, sorted: untimed first, then by time. */
function calItems(d) {
  const key = dateKey(d);
  const hidden = calHiddenFor(key);
  const out = [];
  const hol = holidaysFor(d.getFullYear())[key];
  if (hol && !hidden.includes("hol")) out.push({ src: "tpl", type: "hol", kind: "hol", start: "", end: "", title: hol.name, short: hol.short, detail: "Holiday" });
  const base = state.timelines[key] || templateFor(d);
  base.filter((i) => i.type === "work" || i.type === "coaching" || i.type === "gym").forEach((i) => {
    if (hidden.includes(i.type)) return;
    const gymName = WORKOUT_ROUTINE[d.getDay()] && WORKOUT_ROUTINE[d.getDay()].name;
    let title = i.title, short = "";
    if (i.type === "work") { title = "Work"; }
    if (i.type === "coaching") { title = "Coaching — Beach FC BU09"; short = "Coach"; }
    if (i.type === "gym") {
      const optional = /optional/i.test(i.title);
      title = optional ? "Gym (optional, light)" : "Gym · " + (gymName || "Session");
      short = optional ? "" : (gymName || "Gym");
    }
    out.push({ src: "tpl", type: i.type, kind: CAL_KIND[i.type], start: i.time || "", end: i.end || "", title, short, detail: i.detail || "", coaching: i.type === "coaching" });
  });
  // weekend lifting days live in the routine, not the day template
  const dow = d.getDay();
  if ((dow === 0 || dow === 6) && WORKOUT_ROUTINE[dow] && !hidden.includes("gym") && !base.some((i) => i.type === "gym")) {
    out.push({ src: "tpl", type: "gym", kind: "gym", start: "", end: "", title: "Gym · " + WORKOUT_ROUTINE[dow].name, short: WORKOUT_ROUTINE[dow].name, detail: "Any time today" });
  }
  state.events.filter((e) => e.date === key).forEach((e) => {
    out.push({ src: "event", id: e.id, kind: CAL_KIND[e.kind] || "custom", start: eventStart(e), end: e.end || "",
      timeText: e.start ? "" : (e.time || ""), title: e.title, short: e.title, detail: e.place || "" });
  });
  return out.sort((a, b) => (a.start || "").localeCompare(b.start || ""));
}
function calTimeText(it) {
  if (it.start && it.end) return fmtTimeRange(it.start, it.end);
  if (it.start) return fmtTime(it.start);
  return it.timeText || "All day";
}
function calDeleteItem(key, it) {
  if (it.src === "event") {
    state.events = state.events.filter((x) => x.id !== it.id);
  } else {
    if (!state.calHidden) state.calHidden = {};
    const list = state.calHidden[key] || (state.calHidden[key] = []);
    if (!list.includes(it.type)) list.push(it.type);
    // an explicit delete also takes it off that day's hour by hour
    if (state.timelines[key] && it.type !== "hol") state.timelines[key] = state.timelines[key].filter((i) => i.type !== it.type);
  }
  save(); renderWeek(); renderToday(); renderCoaching();
  if (calDayKey === key) renderCalDay();
}

const CAL_ICON = {
  chev: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  trash: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
};
function calChip(it, withTime) {
  const t = withTime && it.start ? " " + calTimeText(it) : "";
  const label = it.kind === "hol" ? it.title : (it.type === "gym" ? it.title : it.type === "coaching" ? "Coaching" : it.title);
  return el("span", "cal-chip k-" + it.kind, label + t);
}
function calMonday(d) { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate()); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; }
const calFmt = (d, o) => d.toLocaleDateString("en-US", o);

function renderWeek() {
  const body = document.getElementById("calBody");
  if (!body) return;
  body.innerHTML = "";
  document.querySelectorAll("#page-week .cal-seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === calView)));
  const sub = document.getElementById("calSub"), title = document.getElementById("calTitle");
  const tk = todayKey();
  if (calView === "week") {
    const mon = calMonday(calAnchor);
    const days = [...Array(7)].map((_, i) => { const d = new Date(mon); d.setDate(mon.getDate() + i); return d; });
    const thisMon = dateKey(calMonday(new Date())), off = Math.round((mon - calMonday(new Date())) / (7 * 86400000));
    sub.textContent = calFmt(days[0], { month: "short", day: "numeric" }) + " – " + calFmt(days[6], { month: "short", day: "numeric" });
    title.textContent = dateKey(mon) === thisMon ? "This week" : off === 1 ? "Next week" : off === -1 ? "Last week" : "Week of " + calFmt(mon, { month: "short", day: "numeric" });
    const card = el("ul", "cal-week");
    days.forEach((d) => {
      const key = dateKey(d);
      const li = el("li");
      const btn = el("button", "cal-wrow" + (key === tk ? " is-today" : "") + (key < tk ? " is-past" : ""));
      btn.type = "button";
      btn.setAttribute("aria-label", calFmt(d, { weekday: "long", month: "long", day: "numeric" }));
      const date = el("span", "cal-wdate");
      date.appendChild(el("span", "cal-wdow", calFmt(d, { weekday: "short" }).toUpperCase()));
      date.appendChild(el("span", "cal-wnum", String(d.getDate())));
      btn.appendChild(date);
      const chips = el("span", "cal-wchips");
      const items = calItems(d);
      if (!items.length) chips.appendChild(el("span", "cal-wempty", "Nothing planned"));
      items.forEach((it) => chips.appendChild(calChip(it, it.type !== "gym")));
      btn.appendChild(chips);
      const chev = el("span", "cal-chev"); chev.innerHTML = CAL_ICON.chev; btn.appendChild(chev);
      btn.addEventListener("click", () => openCalDay(key));
      li.appendChild(btn); card.appendChild(li);
    });
    body.appendChild(card);
  } else {
    const y = calAnchor.getFullYear(), m = calAnchor.getMonth();
    sub.textContent = String(y);
    title.textContent = calFmt(new Date(y, m, 1), { month: "long" });
    const card = el("div", "cal-month");
    const head = el("div", "cal-mhead");
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach((n) => head.appendChild(el("span", "", n)));
    card.appendChild(head);
    const start = calMonday(new Date(y, m, 1));
    const last = new Date(y, m + 1, 0);
    const end = new Date(last); end.setDate(last.getDate() + (7 - ((last.getDay() + 6) % 7) - 1));
    const grid = el("div", "cal-mgrid");
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const day = new Date(d), key = dateKey(day);
      const cell = el("button", "cal-cell" + (day.getMonth() !== m ? " is-out" : "") + (key === tk ? " is-today" : ""));
      cell.type = "button";
      const items = calItems(day).filter((it) => it.type !== "work");
      cell.setAttribute("aria-label", calFmt(day, { weekday: "long", month: "long", day: "numeric" }) + (items.length ? ", " + items.length + " planned" : ""));
      cell.appendChild(el("span", "cal-cnum", String(day.getDate())));
      items.filter((it) => it.short || it.kind === "custom").slice(0, 3).forEach((it) => cell.appendChild(el("span", "cal-mchip k-" + it.kind, it.short || it.title)));
      const more = items.filter((it) => it.short || it.kind === "custom").length - 3;
      if (more > 0) cell.appendChild(el("span", "cal-more", "+" + more));
      cell.addEventListener("click", () => openCalDay(key));
      grid.appendChild(cell);
    }
    card.appendChild(grid);
    body.appendChild(card);
    const legend = el("div", "cal-legend");
    [["coach", "Coaching"], ["gym", "Gym"], ["hol", "Holiday"], ["custom", "Custom"]].forEach(([k, n]) => {
      const s = el("span", "k-" + k); s.appendChild(el("i")); s.appendChild(document.createTextNode(n)); legend.appendChild(s);
    });
    body.appendChild(legend);
  }
}

function calOpenSheet(id) {
  const s = document.getElementById(id);
  s.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => s.classList.add("is-open")));
}
function calCloseSheet(id) {
  const s = document.getElementById(id);
  s.classList.remove("is-open");
  setTimeout(() => { if (!s.classList.contains("is-open")) s.hidden = true; }, 190);
}
function openCalDay(key) { calDayKey = key; renderCalDay(); calOpenSheet("calDaySheet"); }
function renderCalDay() {
  const key = calDayKey; if (!key) return;
  const [y, mo, da] = key.split("-").map(Number);
  const d = new Date(y, mo - 1, da);
  const diff = Math.round((new Date(y, mo - 1, da, 12) - new Date(todayKey() + "T12:00:00")) / 86400000);
  const rel = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday" : "";
  document.getElementById("calDaySub").textContent = calFmt(d, { weekday: "long" }) + (rel ? " · " + rel : "");
  document.getElementById("calDayTitle").textContent = calFmt(d, { month: "long", day: "numeric" });
  const items = calItems(d);
  document.getElementById("calDayCount").textContent = items.length ? items.length + (items.length === 1 ? " thing" : " things") + " scheduled" : "Nothing scheduled yet";
  document.getElementById("calDayHint").hidden = !items.length;
  const list = document.getElementById("calDayList");
  list.innerHTML = "";
  items.forEach((it) => {
    const li = el("li", "cal-drow k-" + it.kind);
    const content = el(it.coaching ? "button" : "div", "cal-dcontent");
    if (it.coaching) content.type = "button";
    content.appendChild(el("span", "cal-dbar"));
    content.appendChild(el("span", "cal-dtime", calTimeText(it)));
    const main = el("span", "cal-dmain");
    main.appendChild(el("span", "cal-dtitle", it.title));
    if (it.detail || it.coaching) main.appendChild(el("span", "cal-ddetail" + (it.coaching ? " is-link" : ""), it.coaching ? (it.detail.split(" · ")[0] || "El Segundo") + " · Practice plan" : it.detail));
    content.appendChild(main);
    if (it.coaching) {
      const c = el("span", "cal-chev"); c.innerHTML = CAL_ICON.chev; content.appendChild(c);
      content.addEventListener("click", () => { calCloseSheet("calDaySheet"); const t = document.querySelector('.tab-bar [data-tab="coaching"]'); if (t) t.click(); });
    }
    const del = el("button", "cal-del");
    del.type = "button";
    del.setAttribute("aria-label", "Delete " + it.title);
    del.innerHTML = CAL_ICON.trash;
    del.addEventListener("click", () => { if (openSwipeRow === li) openSwipeRow = null; calDeleteItem(key, it); });
    li.appendChild(del);
    li.appendChild(content);
    makeSwipeable(li, content);
    list.appendChild(li);
  });
}

/* add sheet */
let calAddKind = "custom", calTimeOn = false;
function calFmtDateBtn(v) { if (!v) return ""; const [y, m, d] = v.split("-").map(Number); return calFmt(new Date(y, m - 1, d), { weekday: "short", month: "short", day: "numeric" }); }
function calFmtTimeBtn(v) { if (!v) return "None"; const [h, m] = v.split(":").map(Number); return (h % 12 || 12) + ":" + pad(m) + " " + (h >= 12 ? "PM" : "AM"); }
function calSyncAdd() {
  document.getElementById("calDateText").textContent = calFmtDateBtn(document.getElementById("calDate").value);
  document.getElementById("calStartText").textContent = calFmtTimeBtn(document.getElementById("calStart").value);
  document.getElementById("calEndText").textContent = calFmtTimeBtn(document.getElementById("calEnd").value);
  const sw = document.getElementById("calTimeSwitch");
  sw.setAttribute("aria-checked", String(calTimeOn));
  document.getElementById("calNoTime").hidden = calTimeOn;
  document.getElementById("calStartRow").hidden = !calTimeOn;
  document.getElementById("calEndRow").hidden = !calTimeOn;
  document.querySelectorAll("#calAddSheet .cal-types button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === calAddKind)));
  document.getElementById("calAddSave").disabled = !document.getElementById("calWhat").value.trim();
}
function openCalAdd(key, fromDay, kind) {
  calAddReturnToDay = !!fromDay;
  if (fromDay) calCloseSheet("calDaySheet");
  document.getElementById("calAddForm").reset();
  document.getElementById("calDate").value = key || todayKey();
  document.getElementById("calStart").value = "";
  document.getElementById("calEnd").value = "";
  calAddKind = kind || "custom"; calTimeOn = false;
  calSyncAdd();
  calOpenSheet("calAddSheet");
  setTimeout(() => { try { document.getElementById("calWhat").focus({ preventScroll: true }); } catch (e) {} }, 220);
}
function closeCalAdd(saved) {
  calCloseSheet("calAddSheet");
  if (calAddReturnToDay && calDayKey) { setTimeout(() => { renderCalDay(); calOpenSheet("calDaySheet"); }, 200); }
}
(function wireCalendar() {
  if (!document.getElementById("calBody")) return;
  document.querySelectorAll("#page-week .cal-seg button").forEach((b) => b.addEventListener("click", () => {
    calView = b.dataset.view;
    try { localStorage.setItem("todayHub.calView", calView); } catch (e) {}
    renderWeek();
  }));
  const shift = (n) => {
    const d = new Date(calAnchor);
    if (calView === "week") d.setDate(d.getDate() + 7 * n); else { d.setDate(1); d.setMonth(d.getMonth() + n); }
    calAnchor = d; renderWeek();
  };
  document.getElementById("calPrev").addEventListener("click", () => shift(-1));
  document.getElementById("calNext").addEventListener("click", () => shift(1));
  document.getElementById("calToday").addEventListener("click", () => { calAnchor = new Date(); renderWeek(); });
  document.getElementById("calAdd").addEventListener("click", () => openCalAdd(todayKey(), false));
  document.getElementById("calDayAdd").addEventListener("click", () => openCalAdd(calDayKey, true));
  document.getElementById("calDayClose").addEventListener("click", () => { calCloseSheet("calDaySheet"); calDayKey = null; });
  document.getElementById("calDaySheet").addEventListener("click", (e) => { if (e.target.id === "calDaySheet") { calCloseSheet("calDaySheet"); calDayKey = null; } });
  document.getElementById("calAddSheet").addEventListener("click", (e) => { if (e.target.id === "calAddSheet") closeCalAdd(false); });
  document.getElementById("calAddCancel").addEventListener("click", () => closeCalAdd(false));
  ["calWhat", "calDate", "calStart", "calEnd"].forEach((id) => {
    document.getElementById(id).addEventListener("input", calSyncAdd);
    document.getElementById(id).addEventListener("change", calSyncAdd);
  });
  document.getElementById("calTimeSwitch").addEventListener("click", () => {
    calTimeOn = !calTimeOn;
    const s = document.getElementById("calStart");
    if (calTimeOn && !s.value) s.value = "18:00";
    calSyncAdd();
  });
  document.querySelectorAll("#calAddSheet .cal-types button").forEach((b) => b.addEventListener("click", () => { calAddKind = b.dataset.kind; calSyncAdd(); }));
  document.getElementById("calAddForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const title = document.getElementById("calWhat").value.trim();
    const date = document.getElementById("calDate").value;
    if (!title || !date) return;
    const start = calTimeOn ? document.getElementById("calStart").value : "";
    let end = calTimeOn ? document.getElementById("calEnd").value : "";
    if (end && start && end <= start) end = "";
    state.events.push({ id: uid(), date, title, kind: calAddKind, start, end, time: start ? fmtTime(start) : "", place: "" });
    save(); renderWeek(); renderCoaching();
    if (calAddReturnToDay) calDayKey = date;
    closeCalAdd(true);
  });
})();

/* v82: events Sean manages himself — the list shows today onward
   only; once a day passes its events drop off on their own. */
function upcomingEvents() {
  const t = todayKey();
  return state.events.filter((e) => e.date >= t).slice().sort((a, b) => a.date.localeCompare(b.date));
}

/* v44/v82: one shared event row (v40 design — quiet date block,
   title + muted subline, right-aligned time) used by Week and
   Coaching. v82: the row is a swipe row like the rest of the app —
   swipe left to delete, tap to edit in the event sheet. */
function buildEventRow(e) {
  const d = new Date(e.date + "T12:00:00");
  const diff = Math.round((new Date(e.date + "T12:00:00") - new Date(todayKey() + "T12:00:00")) / 86400000);
  const rel = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : "In " + diff + " days";
  const row = el("li", "swipe-row ev-swipe");
  const del = el("button", "swipe-del", "Delete");
  del.type = "button";
  del.addEventListener("click", () => {
    state.events = state.events.filter((x) => x.id !== e.id);
    if (openSwipeRow === row) openSwipeRow = null;
    save(); renderWeek(); renderCoaching();
  });
  row.appendChild(del);
  const content = el("div", "swipe-content ev-content");
  const dateBlock = el("span", "ev-date");
  dateBlock.appendChild(el("span", "ev-mon", d.toLocaleDateString("en-US", { month: "short" }).toUpperCase()));
  dateBlock.appendChild(el("span", "ev-dom", String(d.getDate())));
  content.appendChild(dateBlock);
  const main = el("span", "ev-main");
  main.appendChild(el("span", "ev-title", e.title));
  const sub = [d.toLocaleDateString("en-US", { weekday: "long" }), e.place, rel].filter(Boolean).join(" · ");
  main.appendChild(el("span", "ev-sub", sub));
  content.appendChild(main);
  if (e.time) content.appendChild(el("span", "ev-time", e.time));
  content.addEventListener("click", () => {
    if (row.classList.contains("is-open")) { row.dispatchEvent(new Event("swipe-close")); return; }
    openEventEditor(e);
  });
  row.appendChild(content);
  makeSwipeable(row, content);
  return row;
}

/* v122: Coaching's event rows — flat, swipe for the round trash. */
function c2EventRow(e) {
  const d = new Date(e.date + "T12:00:00");
  const diff = Math.round((d - new Date(todayKey() + "T12:00:00")) / 86400000);
  const rel = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : "In " + diff + " days";
  const row = el("li", "c2-swipe");
  const del = el("button", "c2-del");
  del.type = "button";
  del.setAttribute("aria-label", "Delete " + e.title);
  del.innerHTML = C2_TRASH;
  del.addEventListener("click", () => {
    state.events = state.events.filter((x) => x.id !== e.id);
    if (openSwipeRow === row) openSwipeRow = null;
    save(); renderWeek(); renderCoaching();
  });
  row.appendChild(del);
  const content = el("button", "c2-event");
  content.type = "button";
  const db = el("span", "c2-evdate");
  db.appendChild(el("span", "c2-evmon", d.toLocaleDateString("en-US", { month: "short" }).toUpperCase()));
  db.appendChild(el("span", "c2-evdom", String(d.getDate())));
  content.appendChild(db);
  const main = el("span", "c2-main");
  main.appendChild(el("span", "c2-name", e.title));
  main.appendChild(el("span", "c2-detail", [d.toLocaleDateString("en-US", { weekday: "long" }), e.place, rel].filter(Boolean).join(" · ")));
  content.appendChild(main);
  const t = e.start ? (e.end ? fmtTimeRange(e.start, e.end) : fmtTime(e.start)) : (e.time || "");
  if (t) content.appendChild(el("span", "c2-evtime", t));
  content.addEventListener("click", () => {
    if (row.classList.contains("is-open")) { row.dispatchEvent(new Event("swipe-close")); return; }
    openEventEditor(e);
  });
  row.appendChild(content);
  makeSwipeable(row, content);
  return row;
}

/* ---------- COACHING ---------- */
/* v45: session plan builder — the 90 minutes as blocks in Sean's
   notes format (duration · drill · detail lines). The left column
   shows each block's length and its clock range, counted from the
   5:30pm practice start; the header tracks the running total
   against 90. Tap a drill name to rename it (edit sheet). */
let sessMins = 15;
function fmtClock(totalMins) {
  const h24 = Math.floor(totalMins / 60) % 24;
  const m = totalMins % 60;
  const ap = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return h12 + ":" + String(m).padStart(2, "0") + ap;
}
function fmtRange(start, end) {
  const e = fmtClock(end);
  let s = fmtClock(start);
  if (s.slice(-2) === e.slice(-2)) s = s.slice(0, -2);
  return s + "–" + e;
}
const C2_TRASH = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
const C2_ICON = {
  plus: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L19 7"/></svg>',
  play: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5l12 7-12 7z"/></svg>',
};
function c2Range(start, end) { // minutes → "5:30–5:45", "6:30–7pm"
  return fmtTimeRange(pad(Math.floor(start / 60)) + ":" + pad(start % 60), pad(Math.floor(end / 60)) + ":" + pad(end % 60));
}
/* v122: session plan rows in the flat final-mix style — clock range
   first, minutes under it, coaching points joined on one line.
   Swipe left for the round trash button; tap to edit. */
function renderSessionBlocks() {
  const wrap = document.getElementById("sessBlocks");
  if (!wrap) return;
  wrap.innerHTML = "";
  const blocks = state.coaching.blocks || [];
  let cursor = 17 * 60 + 30; // 5:30pm start
  let total = 0;
  blocks.forEach((b) => {
    total += b.mins;
    const row = el("div", "c2-swipe");
    const del = el("button", "c2-del");
    del.type = "button";
    del.setAttribute("aria-label", "Delete " + b.name);
    del.innerHTML = C2_TRASH;
    del.addEventListener("click", () => {
      state.coaching.blocks = (state.coaching.blocks || []).filter((x) => x.id !== b.id);
      openSwipeRow = null;
      save(); renderCoaching();
    });
    row.appendChild(del);
    const content = el("button", "c2-block");
    content.type = "button";
    const when = el("span", "c2-when");
    when.appendChild(el("span", "c2-range", c2Range(cursor, cursor + b.mins)));
    when.appendChild(el("span", "c2-mins", b.mins + " min"));
    content.appendChild(when);
    const main = el("span", "c2-main");
    main.appendChild(el("span", "c2-name", b.name));
    const pts = (b.details || "").split("\n").map((x) => x.trim()).filter(Boolean);
    if (pts.length) main.appendChild(el("span", "c2-detail", pts.join(" · ")));
    content.appendChild(main);
    content.addEventListener("click", () => {
      if (row.classList.contains("is-open")) { row.dispatchEvent(new Event("swipe-close")); return; }
      openBlockEditor(b);
    });
    row.appendChild(content);
    makeSwipeable(row, content);
    wrap.appendChild(row);
    cursor += b.mins;
  });
  if (!blocks.length) wrap.appendChild(el("div", "c2-empty", "No drills yet. Add one below or from the library."));
  const totalEl = document.getElementById("sessTotal");
  const fill = document.getElementById("sessBarFill");
  const count = document.getElementById("sessCount");
  if (count) count.textContent = blocks.length + (blocks.length === 1 ? " drill" : " drills");
  if (totalEl && fill) {
    const left = 90 - total;
    totalEl.textContent = total + " / 90 min" + (left > 0 ? " · " + left + " left" : left === 0 ? " · full" : " · " + Math.abs(left) + " over");
    totalEl.className = "sess-total" + (total === 90 ? " is-full" : total > 90 ? " is-over" : "");
    fill.style.width = Math.min(100, (total / 90) * 100) + "%";
    fill.className = total === 90 ? "is-full" : total > 90 ? "is-over" : "";
  }
}

/* v81: swipe-to-delete mechanics shared with the Today reminders —
   left swipe reveals the Delete pill; the click a swipe fires on
   release is swallowed in capture so it can't open the editor. */
function makeSwipeable(row, content) {
  const OPEN_X = -84;
  let startX = 0, startY = 0, baseX = 0, dx = 0, dragging = false, horizontal = false, suppressClick = false;
  content.addEventListener("click", (e) => {
    if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); }
  }, true);
  function setX(x, animate) {
    content.style.transition = animate ? "transform .22s ease" : "none";
    content.style.transform = "translateX(" + x + "px)";
  }
  function close() { row.classList.remove("is-open", "is-swiping"); setX(0, true); if (openSwipeRow === row) openSwipeRow = null; }
  content.addEventListener("pointerdown", (e) => {
    startX = e.clientX; startY = e.clientY;
    baseX = row.classList.contains("is-open") ? OPEN_X : 0;
    dx = baseX; dragging = true; horizontal = false;
  });
  content.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const mx = e.clientX - startX, my = e.clientY - startY;
    if (!horizontal && Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my)) {
      horizontal = true;
      row.classList.add("is-swiping");
      if (openSwipeRow && openSwipeRow !== row) openSwipeRow.dispatchEvent(new Event("swipe-close"));
    }
    if (horizontal) { dx = Math.max(OPEN_X, Math.min(0, baseX + mx)); setX(dx, false); }
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (!horizontal) return;
    suppressClick = true;
    row.classList.remove("is-swiping");
    if (dx < OPEN_X / 2) { row.classList.add("is-open"); setX(OPEN_X, true); openSwipeRow = row; }
    else close();
  }
  content.addEventListener("pointerup", endDrag);
  content.addEventListener("pointercancel", endDrag);
  row.addEventListener("swipe-close", close);
}

/* v81: block editor sheet — name, duration chips, details. */
let blockEditTarget = null, blockEditMins = 15;
function openBlockEditor(b) {
  const sheet = document.getElementById("blockSheet");
  if (!sheet) return;
  blockEditTarget = b;
  blockEditMins = b.mins || 15;
  document.getElementById("blockName").value = b.name || "";
  document.getElementById("blockDetails").value = b.details || "";
  document.querySelectorAll("#blockDurs .sess-dur").forEach((x) =>
    x.classList.toggle("is-on", parseInt(x.dataset.mins, 10) === blockEditMins));
  sheet.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
}
function closeBlockEditor() {
  const sheet = document.getElementById("blockSheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  blockEditTarget = null;
  setTimeout(() => { sheet.hidden = true; }, 190);
}
(function wireBlockSheet() {
  const sheet = document.getElementById("blockSheet");
  if (!sheet) return;
  document.querySelectorAll("#blockDurs .sess-dur").forEach((btn) => {
    btn.addEventListener("click", () => {
      blockEditMins = parseInt(btn.dataset.mins, 10) || 15;
      document.querySelectorAll("#blockDurs .sess-dur").forEach((x) => x.classList.toggle("is-on", x === btn));
    });
  });
  document.getElementById("blockSave").addEventListener("click", () => {
    const b = blockEditTarget;
    const name = document.getElementById("blockName").value.trim();
    if (b && name) {
      b.name = name;
      b.mins = blockEditMins;
      b.details = document.getElementById("blockDetails").value.trim();
      save(); renderCoaching();
    }
    closeBlockEditor();
  });
  document.getElementById("blockCancel").addEventListener("click", closeBlockEditor);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeBlockEditor(); });
})();

/* v82: event editor sheet — date, time, title, place. Same fields
   as the Week composer; edits land in state.events and both tabs
   re-render. */
let eventEditTarget = null;
function openEventEditor(e) {
  const sheet = document.getElementById("eventSheet");
  if (!sheet) return;
  eventEditTarget = e;
  document.getElementById("eventDate").value = e.date || "";
  document.getElementById("eventTime").value = e.time || "";
  document.getElementById("eventTitle").value = e.title || "";
  document.getElementById("eventPlace").value = e.place || "";
  sheet.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
}
function closeEventEditor() {
  const sheet = document.getElementById("eventSheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  eventEditTarget = null;
  setTimeout(() => { sheet.hidden = true; }, 190);
}
(function wireEventSheet() {
  const sheet = document.getElementById("eventSheet");
  if (!sheet) return;
  document.getElementById("eventSave").addEventListener("click", () => {
    const e = eventEditTarget;
    const title = document.getElementById("eventTitle").value.trim();
    const date = document.getElementById("eventDate").value;
    if (e && title && date) {
      e.title = title;
      e.date = date;
      e.time = document.getElementById("eventTime").value.trim();
      e.place = document.getElementById("eventPlace").value.trim();
      save(); renderWeek(); renderCoaching();
    }
    closeEventEditor();
  });
  document.getElementById("eventCancel").addEventListener("click", closeEventEditor);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeEventEditor(); });
})();

/* v47: trainings — multiple dated plans. The builder edits the
   active plan (mirrored by save()); the list in the practice card
   holds current/upcoming plans, and a Past sessions card archives
   the rest. Tap a row to load that plan into the builder. */
function planTotal(p) { return (p.blocks || []).reduce((s, b) => s + (b.mins || 0), 0); }
function loadPlan(id) {
  const p = (state.coaching.plans || []).find((x) => x.id === id);
  if (!p) return;
  state.coaching.activePlanId = id;
  state.coaching.theme = p.theme;
  state.coaching.blocks = p.blocks || [];
  state.coaching.planNote = p.note || "";
  save(); renderCoaching();
}

/* v89: Sean finishes a session by hand — it files into Past
   sessions immediately (archived flag, so it shows even before its
   date has passed) and the builder rolls forward to the next
   practice, same as the automatic roll. */
function finishSession() {
  const plans = state.coaching.plans || [];
  const active = plans.find((p) => p.id === state.coaching.activePlanId);
  if (!active || active.archived) return;
  active.archived = true;
  active.archivedAt = todayKey();
  const upcoming = plans
    .filter((p) => !p.archived && p.id !== active.id && p.date >= todayKey())
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (upcoming) { loadPlan(upcoming.id); return; }
  const d = new Date(active.date + "T12:00:00");
  d.setDate(d.getDate() + 1);
  const plan = { id: uid(), date: nextPracticeKey(dateKey(d)), theme: "Passing", blocks: [], note: "" };
  plans.push(plan);
  state.coaching.plans = plans;
  state.coaching.activePlanId = plan.id;
  state.coaching.theme = plan.theme;
  state.coaching.blocks = plan.blocks;
  state.coaching.planNote = "";
  save(); renderCoaching();
}

/* v89: past session viewer — tapping a past session shows what
   was done that day in a read-only sheet; it no longer loads the
   plan back into the builder. */
function openPlanViewer(p) {
  const sheet = document.getElementById("planSheet");
  if (!sheet) return;
  const d = new Date(p.date + "T12:00:00");
  document.getElementById("planSheetTitle").textContent =
    d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const body = document.getElementById("planSheetBody");
  body.innerHTML = "";
  body.appendChild(el("div", "pv-theme", "Theme · " + (p.theme || "Session")));
  let cursor = 17 * 60 + 30; // 5:30pm start, same as the builder
  (p.blocks || []).forEach((b) => {
    const row = el("div", "pv-block");
    const when = el("span", "pv-when");
    when.appendChild(el("span", "pv-mins", b.mins + " min"));
    when.appendChild(el("span", "pv-range", fmtRange(cursor, cursor + b.mins)));
    row.appendChild(when);
    const main = el("span", "pv-main");
    main.appendChild(el("span", "pv-name", b.name));
    (b.details || "").split("\n").map((s) => s.trim()).filter(Boolean)
      .forEach((line) => main.appendChild(el("span", "pv-detail", "— " + line)));
    row.appendChild(main);
    body.appendChild(row);
    cursor += b.mins;
  });
  if (!(p.blocks || []).length) body.appendChild(el("p", "muted-note", "No drills were recorded for this session."));
  const n = (p.blocks || []).length;
  body.appendChild(el("div", "pv-total", planTotal(p) + " min total · " + n + (n === 1 ? " drill" : " drills")));
  sheet.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
}
function closePlanViewer() {
  const sheet = document.getElementById("planSheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  setTimeout(() => { sheet.hidden = true; }, 190);
}
(function wirePlanSheet() {
  const sheet = document.getElementById("planSheet");
  if (!sheet) return;
  document.getElementById("planClose").addEventListener("click", closePlanViewer);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closePlanViewer(); });
})();

/* v90: session date editor — tap the date in the session header
   to move the current practice to a different day. */
function openDateEditor() {
  const p = (state.coaching.plans || []).find((x) => x.id === state.coaching.activePlanId);
  const sheet = document.getElementById("dateSheet");
  if (!p || !sheet) return;
  document.getElementById("dateInput").value = p.date;
  sheet.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
}
function closeDateEditor() {
  const sheet = document.getElementById("dateSheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  setTimeout(() => { sheet.hidden = true; }, 190);
}
(function wireDateSheet() {
  const sheet = document.getElementById("dateSheet");
  if (!sheet) return;
  document.getElementById("dateCancel").addEventListener("click", closeDateEditor);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeDateEditor(); });
  document.getElementById("dateSave").addEventListener("click", () => {
    const v = document.getElementById("dateInput").value;
    const p = (state.coaching.plans || []).find((x) => x.id === state.coaching.activePlanId);
    if (p && /^\d{4}-\d{2}-\d{2}$/.test(v)) { p.date = v; save(); renderCoaching(); }
    closeDateEditor();
  });
})();
function deletePlan(id) {
  state.coaching.plans = (state.coaching.plans || []).filter((p) => p.id !== id);
  if (!state.coaching.plans.length) {
    state.coaching.plans = [{ id: uid(), date: nextPracticeKey(todayKey()), theme: "Passing", blocks: [], note: "" }];
  }
  if (state.coaching.activePlanId === id) {
    const sorted = state.coaching.plans.slice().sort((a, b) => a.date.localeCompare(b.date));
    loadPlan((sorted.find((p) => !p.archived && p.date >= todayKey()) || sorted[sorted.length - 1]).id);
    return;
  }
  save(); renderCoaching();
}
/* v90: past sessions are swipe rows like the rest of the app —
   swipe left for Delete; a tap opens the read-only viewer. */
function planRow(p) {
  const row = el("div", "swipe-row plan-swipe");
  const del = el("button", "swipe-del", "Delete");
  del.type = "button";
  del.addEventListener("click", () => {
    if (openSwipeRow === row) openSwipeRow = null;
    deletePlan(p.id);
  });
  row.appendChild(del);
  const content = el("div", "swipe-content plan-row" + (p.id === state.coaching.activePlanId ? " is-active" : ""));
  const d = new Date(p.date + "T12:00:00");
  const dateBlock = el("span", "ev-date");
  dateBlock.appendChild(el("span", "ev-mon", d.toLocaleDateString("en-US", { month: "short" }).toUpperCase()));
  dateBlock.appendChild(el("span", "ev-dom", String(d.getDate())));
  content.appendChild(dateBlock);
  const main = el("span", "ev-main");
  main.appendChild(el("span", "ev-title", p.theme || "Session"));
  const n = (p.blocks || []).length;
  const bits = [d.toLocaleDateString("en-US", { weekday: "long" }), planTotal(p) + " min", n + (n === 1 ? " block" : " blocks")];
  if (p.date === todayKey()) bits.push("Today");
  main.appendChild(el("span", "ev-sub", bits.join(" · ")));
  content.appendChild(main);
  content.addEventListener("click", () => {
    if (row.classList.contains("is-open")) { row.dispatchEvent(new Event("swipe-close")); return; }
    openPlanViewer(p);
  });
  row.appendChild(content);
  makeSwipeable(row, content);
  return row;
}
function renderPlans() {
  // v48: no trainings list — the builder IS the current practice.
  // Only the Past sessions archive renders here.
  const past = document.getElementById("pastPlans");
  if (!past) return;
  past.innerHTML = "";
  const plans = (state.coaching.plans || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const old = plans.filter((p) => p.archived || p.date < todayKey()).reverse();
  if (!old.length) past.appendChild(el("p", "muted-note", "Nothing here yet — finished trainings land here automatically."));
  old.forEach((p) => past.appendChild(planRow(p)));
  const pc = document.getElementById("pastCount");
  if (pc) { pc.textContent = old.length ? String(old.length) : ""; pc.style.display = old.length ? "" : "none"; }
  const title = document.getElementById("sessTitle");
  const active = plans.find((p) => p.id === state.coaching.activePlanId);
  if (title && active) {
    // v81: just the date — Sean had the "Current practice" and
    // "Session plan" headings removed.
    const d = new Date(active.date + "T12:00:00");
    title.textContent = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + " · 5:30–7pm"; // v122: tap to change the date
  }
}

function renderCoaching() {
  const sel = document.getElementById("themeSelect");
  sel.innerHTML = "";
  PRACTICE_THEMES.forEach((t) => {
    const opt = el("option", "", t);
    opt.value = t;
    if (t === state.coaching.theme) opt.selected = true;
    sel.appendChild(opt);
  });
  renderPlans();
  renderSessionBlocks();
  const list = document.getElementById("coachingEvents");
  list.innerHTML = "";
  const upcomingC = upcomingEvents();
  if (!upcomingC.length) list.appendChild(el("li", "c2-empty", "Nothing coming up. Tap + to add one."));
  upcomingC.forEach((e) => list.appendChild(c2EventRow(e)));

  renderDrills();
}

/* v87: drill collections rebuilt as a drill deck. Real drills come
   from drills.json — a feed Milo builds from Sean's Instagram saved
   collections (same pattern as sleep.json). The six collections are
   a snap-scroll rail of theme cards; the one matching the session
   theme leads and is selected by default. Below it, the selected
   collection's drills render as cards. A search field reaches
   across all 150 drills by title or creator. Every drill card
   shows whether the drill is already in the session plan — tap
   toggles it in or out — and a progress strip mirrors the plan's
   running total so the 90 minutes can be built without scrolling
   back up to the builder. */
let drillsData = null;
let activeDeckId = null;
let drillQuery = "";
let dxAnimate = true;
let dxShowAll = null; // v122: collection id whose full list is open
const THEME_ACCENTS = {
  "Passing": "#2563eb", "Shooting": "#e0651f", "Dribbling": "#7c3aed",
  "Defending": "#0e7a3d", "Transitions": "#0891b2", "Decision Making": "#db2777",
};
function themeGlyph(theme) {
  const paths = {
    "Passing": '<circle cx="5" cy="12" r="2.2"/><circle cx="19" cy="6" r="2.2"/><circle cx="19" cy="18" r="2.2"/><path d="M7 11l9.6-4.2M7 13l9.6 4.2"/>',
    "Shooting": '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
    "Dribbling": '<path d="M3 19l5-5-4-3 6-4-2-2.5"/><circle cx="18.5" cy="17.5" r="2.6"/>',
    "Defending": '<path d="M12 3l7 2.8v5.4c0 4.8-2.9 7.9-7 9.8-4.1-1.9-7-5-7-9.8V5.8z"/>',
    "Transitions": '<path d="M4 7.5h12.5L13 4M20 16.5H7.5L11 20"/>',
    "Decision Making": '<circle cx="6" cy="5.5" r="2.3"/><circle cx="18" cy="8" r="2.3"/><circle cx="11.5" cy="18.5" r="2.3"/><path d="M7.6 7.2l2.6 8.8M15.8 9.7l-2.8 6M8.3 5.8l7.4 1.2"/>',
  };
  const inner = paths[theme] || '<circle cx="12" cy="12" r="7"/>';
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + "</svg>";
}
async function loadDrills() {
  try {
    const res = await fetch("drills.json?ts=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    drillsData = await res.json();
    renderDrills();
  } catch (e) { /* offline — fallback names render instead */ }
}
function drillCollections() {
  if (drillsData && Array.isArray(drillsData.collections)) return drillsData.collections;
  return DRILL_COLLECTIONS.map((c) => ({
    id: "local-" + c.name, name: c.name,
    theme: c.name.replace(/^U9 /, ""), drills: [],
  }));
}
function drillInPlan(d) {
  return (state.coaching.blocks || []).some((b) => b.name === d.title);
}
function renderDrills() {
  const deck = document.getElementById("dxDeck");
  if (!deck) return;
  const theme = (state.coaching.theme || "").toLowerCase();
  const cols = drillCollections().slice().sort((a, b) => {
    const am = (a.theme || "").toLowerCase() === theme ? 0 : 1;
    const bm = (b.theme || "").toLowerCase() === theme ? 0 : 1;
    return am - bm;
  });
  if (!cols.some((c) => c.id === activeDeckId)) {
    const match = cols.find((c) => (c.theme || "").toLowerCase() === theme);
    activeDeckId = ((match || cols[0] || {}).id) || null;
  }
  deck.innerHTML = "";
  cols.forEach((c) => {
    const card = el("button", "c2-tile" + (c.id === activeDeckId ? " is-active" : ""));
    card.type = "button";
    card.setAttribute("aria-pressed", String(c.id === activeDeckId));
    card.appendChild(el("span", "c2-tile-name", (c.theme || c.name).replace("Decision Making", "Decisions")));
    const n = (c.drills || []).length;
    const freshN = (c.drills || []).filter((d) => d.fresh).length;
    const inPlan = (c.drills || []).filter(drillInPlan).length;
    card.appendChild(el("span", "c2-tile-meta", inPlan ? n + " · " + inPlan + " in plan" : freshN ? n + " · " + freshN + " new" : n + " drills"));
    card.addEventListener("click", () => {
      activeDeckId = c.id;
      drillQuery = "";
      const s = document.getElementById("dxSearch");
      if (s) s.value = "";
      dxAnimate = true;
      renderDrills();
    });
    deck.appendChild(card);
  });
  const totalEl = document.getElementById("dxTotal");
  if (totalEl) totalEl.textContent = cols.reduce((s, c) => s + (c.drills || []).length, 0) + " drills";
  renderDrillList();
  const note = document.getElementById("drillsNote");
  if (note && drillsData && drillsData.updatedAt) {
    const d = new Date(drillsData.updatedAt);
    note.textContent = "Synced from your Instagram collections · " + d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }
}
function renderDrillProgress() {
  const host = document.getElementById("dxProgress");
  if (!host) return;
  const blocks = state.coaching.blocks || [];
  const total = blocks.reduce((s, b) => s + (b.mins || 0), 0);
  const stateCls = total === 90 ? " is-full" : total > 90 ? " is-over" : "";
  host.innerHTML = "";
  const row = el("div", "dx-prog-row");
  row.appendChild(el("span", "dx-prog-label", "Session plan"));
  row.appendChild(el("span", "dx-prog-val" + stateCls, total + " / 90 min · " + blocks.length + (blocks.length === 1 ? " drill" : " drills")));
  host.appendChild(row);
  const bar = el("div", "dx-prog-bar");
  const fill = el("span", "dx-prog-fill" + stateCls);
  fill.style.width = Math.min(100, (total / 90) * 100) + "%";
  bar.appendChild(fill);
  host.appendChild(bar);
}
function renderDrillList() {
  const list = document.getElementById("dxList");
  if (!list) return;
  list.innerHTML = "";
  list.classList.toggle("dx-anim", dxAnimate);
  dxAnimate = false;
  const q = drillQuery.trim().toLowerCase();
  const items = [];
  if (q) {
    drillCollections().forEach((c) => (c.drills || []).forEach((d) => {
      if ((d.title || "").toLowerCase().includes(q) || (d.creator || "").toLowerCase().includes(q)) items.push({ d, c });
    }));
  } else {
    const c = drillCollections().find((x) => x.id === activeDeckId);
    if (c) (c.drills || []).forEach((d) => items.push({ d, c }));
  }
  /* v88: fresh rotation picks always surface first. */
  items.sort((a, b) => (b.d.fresh ? 1 : 0) - (a.d.fresh ? 1 : 0));
  if (!items.length) {
    list.appendChild(el("p", "c2-empty", q ? "No drills match \u201C" + drillQuery.trim() + "\u201D." : "Drills sync from Instagram — ask Milo to refresh the feed."));
    return;
  }
  if (q) list.appendChild(el("div", "c2-results", items.length + (items.length === 1 ? " result" : " results") + " across all collections"));
  const LIMIT = 8;
  const showAll = q || dxShowAll === activeDeckId;
  items.slice(0, showAll ? items.length : LIMIT).forEach(({ d, c }) => {
    const row = el("div", "c2-drill");
    const main = el("span", "c2-main");
    main.appendChild(el("span", "c2-name", d.title));
    const sub = el("span", "c2-detail");
    if (d.fresh) sub.appendChild(el("b", "c2-new", "NEW"));
    const bits = [d.creator ? "@" + d.creator : "", q && c.theme ? c.theme : ""].filter(Boolean).join(" · ");
    if (bits) sub.appendChild(document.createTextNode((d.fresh ? " · " : "") + bits));
    if (d.fresh || bits) main.appendChild(sub);
    row.appendChild(main);
    if (d.url) {
      const watch = el("a", "c2-icon-btn c2-watch");
      watch.href = d.url; watch.target = "_blank"; watch.rel = "noopener";
      watch.setAttribute("aria-label", "Watch " + d.title);
      watch.innerHTML = C2_ICON.play;
      row.appendChild(watch);
    }
    const inPlan = drillInPlan(d);
    const btn = el("button", "c2-icon-btn c2-addbtn" + (inPlan ? " is-in" : ""));
    btn.type = "button";
    btn.innerHTML = inPlan ? C2_ICON.check : C2_ICON.plus;
    btn.setAttribute("aria-label", (inPlan ? "Remove " : "Add ") + d.title + (inPlan ? " from" : " to") + " the session plan");
    btn.addEventListener("click", () => {
      state.coaching.blocks = state.coaching.blocks || [];
      if (drillInPlan(d)) {
        state.coaching.blocks = state.coaching.blocks.filter((b) => b.name !== d.title);
      } else {
        state.coaching.blocks.push({ id: uid(), mins: 15, name: d.title, details: d.creator ? "@" + d.creator : "" });
      }
      save(); renderCoaching();
    });
    row.appendChild(btn);
    list.appendChild(row);
  });
  if (!q && items.length > LIMIT) {
    const c = drillCollections().find((x) => x.id === activeDeckId);
    const more = el("button", "c2-more", showAll ? "Show fewer" : "See all " + items.length + " " + ((c && c.theme) || "").toLowerCase() + " drills");
    more.type = "button";
    more.addEventListener("click", () => { dxShowAll = showAll ? null : activeDeckId; renderDrillList(); });
    list.appendChild(more);
  }
}

/* ---------- HEALTH ---------- */
/* v26: compact Sleep Score card; tap toggles the full breakdown,
   expanded in place here in the Health tab (no pop-up sheet). */
function renderSleepPreview() {
  const host = document.getElementById("sleepPreview");
  if (!host) return;
  const s = SLEEP_DATA;
  host.innerHTML = "";
  if (!s) {
    // v34: no real night recorded yet — clean empty state, no numbers.
    const card = el("div", "sleep-score-card");
    const left = el("span", "sleep-score-left");
    const ring = el("span", "sleep-ring");
    ring.style.setProperty("--p", 0);
    setSleepRingVars(ring, 0);
    const rin = el("span", "sleep-ring-in");
    rin.appendChild(el("b", "", "—"));
    ring.appendChild(rin);
    left.appendChild(ring);
    const txt = el("span", "sleep-score-txt");
    txt.appendChild(el("span", "sleep-score-label", "SLEEP SCORE"));
    txt.appendChild(el("span", "sleep-score-sub", "No data yet — your Watch hasn't reported a night"));
    left.appendChild(txt);
    card.appendChild(left);
    host.appendChild(card);
    host.appendChild(el("p", "muted-note", "If you wore your Watch last night, sleep tracking is probably off: on your iPhone check that a Sleep Schedule is set (Health → Sleep), \u201CTrack Sleep with Apple Watch\u201D is on, and Sleep Focus was active overnight. Once a night registers, your score lands here each morning."));
    return;
  }

  const card = el("button", "sleep-score-card");
  card.type = "button";
  card.setAttribute("aria-expanded", sleepOpen ? "true" : "false");
  const left = el("span", "sleep-score-left");
  const ring = el("span", "sleep-ring");
  ring.style.setProperty("--p", s.score);
  setSleepRingVars(ring, s.score);
  const rin = el("span", "sleep-ring-in");
  rin.appendChild(el("b", "", String(s.score)));
  ring.appendChild(rin);
  left.appendChild(ring);
  const txt = el("span", "sleep-score-txt");
  txt.appendChild(el("span", "sleep-score-label", "SLEEP SCORE"));
  txt.appendChild(el("span", "sleep-score-sub", fmtDur(s.asleepMin) + " asleep · " + s.bedTime + " – " + s.wakeTime));
  left.appendChild(txt);
  card.appendChild(left);
  card.appendChild(el("span", "hc-chev", sleepOpen ? "▾" : "▸"));
  card.addEventListener("click", () => { sleepOpen = !sleepOpen; renderHealth(); });
  host.appendChild(card);

  const detail = el("div", "sleep-detail");
  detail.hidden = !sleepOpen;
  if (sleepOpen) {
    // Stage bar, proportional to time in bed.
    const bar = el("div", "stage-bar");
    const segTotal = s.inBedMin || ((s.deepMin || 0) + (s.remMin || 0) + (s.coreMin || 0) + (s.awakeMin || 0)) || 1;
    const seg = (min, cls, label) => {
      const d = el("span", "stage-seg " + cls);
      d.style.width = ((min || 0) / segTotal * 100) + "%";
      d.title = label + " " + fmtDur(min);
      return d;
    };
    bar.appendChild(seg(s.deepMin, "st-deep", "Deep"));
    bar.appendChild(seg(s.remMin, "st-rem", "REM"));
    bar.appendChild(seg(s.coreMin, "st-core", "Core"));
    bar.appendChild(seg(s.awakeMin, "st-awake", "Awake"));
    detail.appendChild(bar);
    const legend = el("div", "stage-legend");
    [["Deep", s.deepMin, "st-deep"], ["REM", s.remMin, "st-rem"], ["Core", s.coreMin, "st-core"], ["Awake", s.awakeMin, "st-awake"]]
      .forEach(([label, min, cls]) => {
        const item = el("span", "stage-key");
        item.appendChild(el("i", "stage-dot " + cls));
        item.appendChild(document.createTextNode(label + " " + fmtDur(min)));
        legend.appendChild(item);
      });
    detail.appendChild(legend);

    // Real feeds may lack some vitals — show only what's present.
    const rows = [];
    const addRow = (k, v) => { if (v !== null && v !== undefined && v !== "") rows.push([k, v]); };
    addRow("Time asleep", s.asleepMin != null ? fmtDur(s.asleepMin) : null);
    addRow("Time in bed", s.inBedMin != null ? fmtDur(s.inBedMin) : null);
    addRow("In bed", s.bedTime);
    addRow("Fell asleep", s.asleepTime);
    addRow("Woke up", s.wakeTime);
    addRow("Sleep efficiency", s.efficiency != null ? s.efficiency + "%" : null);
    addRow("Awakenings", s.awakenings != null ? String(s.awakenings) : null);
    addRow("Resting heart rate", s.restingHr != null ? s.restingHr + " bpm" : null);
    addRow("Avg heart rate", s.avgHr != null ? s.avgHr + " bpm" : null);
    addRow("HRV", s.hrvMs != null ? s.hrvMs + " ms" : null);
    addRow("Respiratory rate", s.respRate != null ? s.respRate + " /min" : null);
    addRow("Blood oxygen", s.spo2 != null ? s.spo2 + "%" : null);
    addRow("Wrist temp", s.wristTemp != null ? s.wristTemp + " vs baseline" : null);
    const list = el("div", "sleep-rows");
    rows.forEach(([k, v]) => {
      const r = el("div", "sleep-row");
      r.appendChild(el("span", "sleep-row-k", k));
      r.appendChild(el("span", "sleep-row-v", v));
      list.appendChild(r);
    });
    detail.appendChild(list);
  }
  host.appendChild(detail);
}

/* v51: the coach plan. plan.json is a feed Milo authors from Sean's
   targets (protein, balanced carbs/fat/fiber, $300 budget): a daily
   menu with macros, the weekly grocery list, and the recipes. Sean
   states targets; the plan says what to eat. */
let PLAN_DATA = null;
let planGroceriesOpen = false;
let planRecipesOpen = false;
let openRecipeId = null;   // v52: which meal card shows its recipe
let openSwapSlot = null;   // v52: which slot shows its swap list
async function loadPlanFeed() {
  try {
    const res = await fetch("plan.json?ts=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    PLAN_DATA = await res.json();
    renderHealth();
    renderToday(); // v100: meal names flow into Hour by Hour once the plan lands
  } catch (e) { /* offline — meals fall back to plain check-offs */ }
}

/* v97: the coached cardio plan. cardio.json is a feed Milo authors
   weekly from Sean's difficulty scores and notes: the week's three
   prescribed sessions, which Sean logs against with a 1–10 score. */
let CARDIO_DATA = null;
async function loadCardioFeed() {
  try {
    const res = await fetch("cardio.json?ts=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    CARDIO_DATA = await res.json();
    renderHealth();
  } catch (e) { /* offline — cardio card falls back to the plain log */ }
}
function renderPlanExtras() {
  const host = document.getElementById("planExtras");
  if (!host) return;
  host.innerHTML = "";
  if (!PLAN_DATA) return;
  const t = PLAN_DATA.targets || {};
  const head = el("p", "plan-targets",
    "Coach targets · " + (t.protein || 170) + "g protein · ~" + (t.carbs || "") + "g carbs · ~" + (t.fat || "") + "g fat · ~" + (t.fiber || "") + "g fiber · ~" + (t.calories || "") + " kcal");
  host.appendChild(head);
  // v112: plan freshness — the rotation date, so a stale plan is visible.
  if (PLAN_DATA.updatedAt) {
    const upd = new Date(PLAN_DATA.updatedAt + (PLAN_DATA.updatedAt.length === 10 ? "T12:00:00" : ""));
    if (!isNaN(upd)) host.appendChild(el("p", "muted-note",
      "Plan rotated " + upd.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + " — a fresh set of defaults lands every Sunday."));
  }

  // v54: Weekly grocery run — a collapsible panel that fits the
  // meals card. Collapsed it is one tidy bar (title, totals, store
  // count); expanded it opens into per-store cards whose rows can
  // be ticked off while shopping (checks reset each week).
  const total = (PLAN_DATA.groceries || []).reduce((s, g) => s + (g.est || 0), 0);
  const stores = [];
  (PLAN_DATA.groceries || []).forEach((g) => { const s = g.store || "Store"; if (!stores.includes(s)) stores.push(s); });
  const wk = (() => { const d = new Date(); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return dateKey(d); })();
  state.grocChecked = state.grocChecked || {};
  const checked = state.grocChecked[wk] || {};
  const doneCount = (PLAN_DATA.groceries || []).filter((g) => checked[g.item]).length;

  const panel = el("div", "groc-panel");
  const headBtn = el("button", "groc-toggle");
  headBtn.type = "button";
  const hLeft = el("span", "groc-toggle-left");
  hLeft.appendChild(el("span", "groc-toggle-title", "Weekly grocery run"));
  hLeft.appendChild(el("span", "groc-toggle-sub", stores.length + " stops \u00b7 " + (PLAN_DATA.groceries || []).length + " items" + (doneCount ? " \u00b7 " + doneCount + " in the cart" : "")));
  headBtn.appendChild(hLeft);
  const hRight = el("span", "groc-toggle-right");
  hRight.appendChild(el("span", "groc-total-chip", "~$" + total + "/wk"));
  hRight.appendChild(el("span", "hc-chev", planGroceriesOpen ? "\u25be" : "\u25b8"));
  headBtn.appendChild(hRight);
  headBtn.addEventListener("click", () => { planGroceriesOpen = !planGroceriesOpen; renderHealth(); });
  panel.appendChild(headBtn);

  if (planGroceriesOpen) {
    const bodyWrap = el("div", "groc-body");
    stores.forEach((s) => {
      const items = (PLAN_DATA.groceries || []).filter((g) => (g.store || "Store") === s);
      const sub = items.reduce((sum, g) => sum + (g.est || 0), 0);
      const card = el("div", "groc-store-card");
      const sHead = el("div", "groc-store-head");
      sHead.appendChild(el("span", "groc-store-name", s));
      sHead.appendChild(el("span", "groc-store-sub", "$" + sub));
      card.appendChild(sHead);
      items.forEach((g) => {
        const isDone = !!checked[g.item];
        const row = el("button", "groc-item-row" + (isDone ? " is-done" : ""));
        row.type = "button";
        row.appendChild(el("span", "groc-check", isDone ? "\u2713" : ""));
        const tx = el("span", "groc-item-txt");
        tx.appendChild(el("span", "groc-item-name", g.item));
        tx.appendChild(el("span", "groc-item-qty", g.qty));
        row.appendChild(tx);
        row.appendChild(el("span", "groc-item-est", "$" + g.est));
        row.addEventListener("click", () => {
          state.grocChecked[wk] = state.grocChecked[wk] || {};
          if (state.grocChecked[wk][g.item]) delete state.grocChecked[wk][g.item];
          else state.grocChecked[wk][g.item] = true;
          save(); renderHealth();
        });
        card.appendChild(row);
      });
      bodyWrap.appendChild(card);
    });
    const foot = el("p", "groc-foot", "Weekly total ~$" + total + " \u00b7 ~$" + Math.round(total * 4.33) + "/month \u00b7 tap an item as it goes in the cart");
    bodyWrap.appendChild(foot);
    panel.appendChild(bodyWrap);
  }
  host.appendChild(panel);
}

/* v50: daily protein bar — total vs goal, on the same red → yellow
   → green scale as the Day Score systems. Tap the goal to change it. */
function renderProteinSummary(meals) {
  const host = document.getElementById("proteinSummary");
  if (!host) return;
  host.innerHTML = "";
  const goal = state.proteinGoal || 170;
  const day = (state.proteinLog && state.proteinLog[todayKey()]) || {};
  // v51: count everything logged today (meals + snack + dessert).
  const total = Object.values(day).reduce((s, v) => s + (Number(v) || 0), 0);
  const pct = Math.max(0, Math.min(100, Math.round(total / goal * 100)));

  const wrap = el("div", "protein-summary");
  const head = el("div", "protein-head");
  head.appendChild(el("span", "protein-label", "PROTEIN TODAY"));
  const val = el("button", "protein-val", total + " / " + goal + " g");
  val.type = "button";
  val.title = "Tap to change your daily protein goal";
  val.addEventListener("click", () => {
    openTextEditor("Daily protein goal (grams)", String(goal), (v) => {
      const n = parseInt(v, 10);
      if (n > 0) { state.proteinGoal = n; save(); renderHealth(); }
    });
  });
  head.appendChild(val);
  wrap.appendChild(head);
  const bar = el("div", "protein-bar");
  const fill = el("i", "");
  fill.style.width = pct + "%";
  fill.style.background = scoreColor(pct);
  if (pct >= 100) fill.style.boxShadow = "0 0 10px rgba(34,181,115,.65)";
  bar.appendChild(fill);
  wrap.appendChild(bar);
  wrap.appendChild(el("p", "protein-sub", total >= goal ? "Goal reached — nice work." : (goal - total) + " g to go · aim for ~" + Math.round(goal / 3) + " g per meal across 3 meals"));
  host.appendChild(wrap);
}

/* v96: most recent logged session for an exercise before a date —
   drives the "Last time" line and the set editor's prefills. */
function lastLogFor(exId, beforeKey) {
  const log = state.workoutLog || {};
  const keys = Object.keys(log).filter((k) => k < beforeKey).sort().reverse();
  for (const k of keys) {
    const sets = (log[k] || {})[exId];
    if (sets && sets.some(Boolean)) return { key: k, sets };
  }
  return null;
}

/* v115: double-progression flag (Sean's plan rule): when the most
   recent prior session hit the TOP of the rep range on every set,
   the exercise earns a weight jump — +5 lb, or +10 lb on the big
   lower-body compounds (step field). Returns the base weight, the
   step and the suggested next weight, or null. */
function progressionFor(ex, beforeKey) {
  const last = lastLogFor(ex.id, beforeKey);
  if (!last) return null;
  const m = String(ex.reps).match(/(\d+)\s*[–-]\s*(\d+)/);
  if (!m) return null;
  const top = Number(m[2]);
  const logged = last.sets.slice(0, ex.sets);
  if (logged.length < ex.sets || logged.some((s) => !s)) return null;
  if (!logged.every((s) => Number(s.r) >= top)) return null;
  const base = Math.max.apply(null, logged.map((s) => Number(s.w) || 0));
  if (!(base > 0)) return null;
  const step = ex.step || 5;
  return { base, step, next: base + step, top, repsHit: logged.map((s) => s.r).join("/") };
}

/* v96: today's session with per-set logging — every set is a chip
   showing its logged weight × reps; tap a chip to log or edit it
   in the set editor sheet. (Replaces the v64 single-weight button
   + check-off pips; the pip array is still mirrored so the Today
   command center keeps counting completed sets.) */
function renderWorkoutSession(dow) {
  const wrap = document.getElementById("workoutSession");
  if (!wrap) return;
  wrap.innerHTML = "";
  state.workoutSets = state.workoutSets || {};
  state.workoutWeights = state.workoutWeights || {};
  state.workoutLog = state.workoutLog || {};
  const session = WORKOUT_ROUTINE[dow];
  if (!session) return;
  const key = dateKey(new Date());
  const logToday = state.workoutLog[key] || {};
  let doneEx = 0;
  session.exercises.forEach((ex) => {
    const row = el("div", "wo-ex");
    const main = el("div", "wo-main");
    main.appendChild(el("div", "wo-name", ex.name));
    main.appendChild(el("div", "wo-meta", ex.sets + " × " + ex.reps));
    const last = lastLogFor(ex.id, key);
    if (last) {
      const bits = last.sets.filter(Boolean).map((s) => (s.w || "—") + "×" + (s.r || "—"));
      if (bits.length) main.appendChild(el("div", "wo-last", "Last time: " + bits.join(" · ")));
    }
    // v115: progression flag — hidden once today's sets are all logged.
    const prog = progressionFor(ex, key);
    const todayEntries = (logToday[ex.id] || []).filter(Boolean);
    if (prog && todayEntries.length < ex.sets) {
      main.appendChild(el("div", "wo-prog",
        "↑ +" + prog.step + " lb — hit " + prog.repsHit + " at " + prog.base + " lb last time · try " + prog.next + " lb"));
    }
    row.appendChild(main);
    const chips = el("div", "wo-setchips");
    const entries = logToday[ex.id] || [];
    let doneSets = 0;
    for (let i = 0; i < ex.sets; i++) {
      const e = entries[i];
      if (e) doneSets++;
      const c = el("button", "wo-setchip" + (e ? " is-done" : ""),
        (i + 1) + (e ? " · " + (e.w || "—") + " × " + (e.r || "—") : " · log"));
      c.type = "button";
      c.addEventListener("click", () => openSetEditor(ex, i));
      chips.appendChild(c);
    }
    if (doneSets >= ex.sets) doneEx++;
    row.appendChild(chips);
    wrap.appendChild(row);
  });
  wrap.appendChild(el("p", "wo-progress",
    doneEx + " of " + session.exercises.length + " exercises complete · tap a set to log its weight and reps"));
  renderWorkoutWeek();
}

/* v96: per-set editor sheet — weight and reps for one set. */
let setEditEx = null, setEditIdx = 0;
function openSetEditor(ex, idx) {
  const sheet = document.getElementById("setSheet");
  if (!sheet) return;
  setEditEx = ex; setEditIdx = idx;
  const key = dateKey(new Date());
  state.workoutLog = state.workoutLog || {};
  const today = (state.workoutLog[key] || {})[ex.id] || [];
  const cur = today[idx];
  document.getElementById("setSheetTitle").textContent = ex.name + " — Set " + (idx + 1);
  let w = cur ? (cur.w || "") : "", r = cur ? (cur.r || "") : "";
  if (!cur) {
    const last = lastLogFor(ex.id, key);
    if (last && last.sets[idx]) {
      w = last.sets[idx].w || ""; r = last.sets[idx].r || "";
      // v115: a live progression flag bumps the prefilled weight by
      // the step, so the suggested weight is already in the box.
      const prog = progressionFor(ex, key);
      if (prog && Number(w) > 0) w = String(Number(w) + prog.step);
    }
    else if (idx > 0 && today[idx - 1]) { w = today[idx - 1].w || ""; }
    else if (state.workoutWeights && state.workoutWeights[ex.id]) {
      const m = String(state.workoutWeights[ex.id]).match(/[\d.]+/);
      if (m) w = m[0];
    }
  }
  document.getElementById("setWeight").value = w;
  document.getElementById("setReps").value = r;
  document.getElementById("setClear").style.display = cur ? "" : "none";
  sheet.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
}
function closeSetEditor() {
  const sheet = document.getElementById("setSheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  setTimeout(() => { sheet.hidden = true; }, 190);
}
function writeSetEntry(ex, idx, entry) {
  const key = dateKey(new Date());
  state.workoutLog = state.workoutLog || {};
  state.workoutLog[key] = state.workoutLog[key] || {};
  const arr = state.workoutLog[key][ex.id] || [];
  arr[idx] = entry;
  state.workoutLog[key][ex.id] = arr;
  /* Mirror the pip array so the command center keeps counting. */
  state.workoutSets = state.workoutSets || {};
  state.workoutSets[key] = state.workoutSets[key] || {};
  const pips = state.workoutSets[key][ex.id] || [];
  pips[idx] = !!entry;
  state.workoutSets[key][ex.id] = pips;
  if (entry && entry.w) { state.workoutWeights = state.workoutWeights || {}; state.workoutWeights[ex.id] = entry.w + " lb"; }
  save(); renderHealth();
}
(function wireSetSheet() {
  const sheet = document.getElementById("setSheet");
  if (!sheet) return;
  document.getElementById("setCancel").addEventListener("click", closeSetEditor);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeSetEditor(); });
  document.getElementById("setClear").addEventListener("click", () => {
    if (setEditEx) writeSetEntry(setEditEx, setEditIdx, null);
    closeSetEditor();
  });
  document.getElementById("setSave").addEventListener("click", () => {
    if (!setEditEx) return;
    const w = document.getElementById("setWeight").value.trim();
    const r = document.getElementById("setReps").value.trim();
    writeSetEntry(setEditEx, setEditIdx, (w || r) ? { w, r } : null);
    closeSetEditor();
  });
})();

/* v97: this week's prescribed cardio sessions from the coach feed.
   Each row logs against the feed session with a difficulty score
   and a note; Milo reviews them weekly and authors the next week. */
function infoBtn(title, body) {
  const b = el("button", "cp-info", "i");
  b.type = "button";
  b.setAttribute("aria-label", "More info");
  b.addEventListener("click", () => openInfoSheet(title, body));
  return b;
}
function renderCardioPlan() {
  const host = document.getElementById("cardioPlan");
  if (!host) return;
  host.innerHTML = "";
  if (!CARDIO_DATA || !Array.isArray(CARDIO_DATA.sessions)) return;
  const head = el("div", "cp-head");
  head.appendChild(el("span", "cp-week", "Week " + CARDIO_DATA.week + " · " + CARDIO_DATA.phase));
  if (CARDIO_DATA.coachNote) head.appendChild(infoBtn("Coach's note — Week " + CARDIO_DATA.week, CARDIO_DATA.coachNote));
  host.appendChild(head);
  CARDIO_DATA.sessions.forEach((s) => {
    const entry = (state.runLog || []).find((r) => r.sessionKey === s.key);
    const row = el("div", "cp-row" + (entry ? " is-done" : ""));
    const d = new Date(s.date + "T12:00:00");
    const dateBlock = el("div", "cp-date");
    dateBlock.appendChild(el("span", "cp-dow", isNaN(d) ? "" : d.toLocaleDateString("en-US", { weekday: "short" })));
    dateBlock.appendChild(el("span", "cp-dom", isNaN(d) ? "?" : String(d.getDate())));
    row.appendChild(dateBlock);
    const main = el("div", "cp-main");
    main.appendChild(el("div", "cp-name", s.name || s.title));
    const pills = el("div", "cp-pills");
    if (s.dur) pills.appendChild(el("span", "cp-pill", s.dur));
    if (s.pace) pills.appendChild(el("span", "cp-pill cp-pill-pace", s.pace));
    if (s.extra) pills.appendChild(el("span", "cp-pill", s.extra));
    if (pills.children.length) main.appendChild(pills);
    row.appendChild(main);
    if (entry && entry.score) row.appendChild(el("span", "cp-done", "✓ " + entry.score + "/10"));
    if (s.detail) row.appendChild(infoBtn(s.title, s.detail));
    const btn = el("button", "cp-log", entry ? "Edit" : "Log");
    btn.type = "button";
    btn.addEventListener("click", () => openRunSheet(s));
    row.appendChild(btn);
    host.appendChild(row);
  });
}

/* v98: generic coach-info sheet — the explanations live here,
   behind the ⓘ buttons, instead of filling the card. */
function openInfoSheet(title, body) {
  const sheet = document.getElementById("infoSheet");
  if (!sheet) return;
  document.getElementById("infoSheetTitle").textContent = title;
  document.getElementById("infoSheetBody").textContent = body;
  sheet.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
}
function closeInfoSheet() {
  const sheet = document.getElementById("infoSheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  setTimeout(() => { sheet.hidden = true; }, 190);
}
(function wireInfoSheet() {
  const sheet = document.getElementById("infoSheet");
  if (!sheet) return;
  document.getElementById("infoClose").addEventListener("click", closeInfoSheet);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeInfoSheet(); });
})();

/* v98: run history — only the 3 most recent entries are shown.
   Everything older lives behind an "All sessions" toggle, grouped
   by program week, so the card never turns into an endless scroll. */
let runHistoryOpen = false;
try { runHistoryOpen = localStorage.getItem("todayHub.runHistoryOpen") === "1"; } catch (e) { /* private mode */ }
function runRow(r) {
  const li = el("li", "run-row");
  const d = new Date(r.date + "T12:00:00");
  li.appendChild(el("span", "run-date", isNaN(d) ? r.date : d.toLocaleDateString("en-US", { month: "short", day: "numeric" })));
  li.appendChild(el("span", "run-detail", r.detail));
  if (r.pace) li.appendChild(el("span", "run-score", r.pace));
  if (r.score) li.appendChild(el("span", "run-score", r.score + "/10"));
  if (r.note) li.appendChild(el("span", "run-note", r.note));
  return li;
}
function runGroupLabel(r) {
  const m = /^w(\d+)-/.exec(r.sessionKey || "");
  if (m) return "Week " + m[1];
  const d = new Date(r.date + "T12:00:00");
  if (isNaN(d)) return r.date;
  const mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return "Week of " + mon.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
function renderRunHistory() {
  const runs = document.getElementById("runLog");
  if (!runs) return;
  runs.innerHTML = "";
  const all = (state.runLog || []).slice().reverse(); // newest first
  if (!all.length) { runs.appendChild(el("li", "run-empty", "No cardio logged yet.")); return; }
  /* v99: no recent entries on the card — everything lives behind
     the All sessions toggle, grouped by week. */
  const li = el("li", "run-more-row");
  const btn = el("button", "run-more-btn", "All sessions (" + all.length + ") " + (runHistoryOpen ? "▴" : "▾"));
  btn.type = "button";
  btn.addEventListener("click", () => {
    runHistoryOpen = !runHistoryOpen;
    try { localStorage.setItem("todayHub.runHistoryOpen", runHistoryOpen ? "1" : "0"); } catch (e) { /* ignore */ }
    renderHealth();
  });
  li.appendChild(btn);
  runs.appendChild(li);
  if (!runHistoryOpen) return;
  let lastGroup = null;
  all.forEach((r) => {
    const g = runGroupLabel(r);
    if (g !== lastGroup) { lastGroup = g; runs.appendChild(el("li", "run-group", g)); }
    runs.appendChild(runRow(r));
  });
}

/* v97: cardio session logger — difficulty 1–10 plus a note. */
let runEditSession = null, runEditScore = 0;
function paintScoreChips() {
  const host = document.getElementById("scoreChips");
  if (!host) return;
  host.innerHTML = "";
  for (let n = 1; n <= 10; n++) {
    const b = el("button", "score-chip" + (n === runEditScore ? " is-sel" : ""), String(n));
    b.type = "button";
    b.addEventListener("click", () => { runEditScore = n; paintScoreChips(); });
    host.appendChild(b);
  }
}
function openRunSheet(session) {
  const sheet = document.getElementById("runSheet");
  if (!sheet) return;
  runEditSession = session;
  const entry = (state.runLog || []).find((r) => r.sessionKey === session.key);
  runEditScore = entry && entry.score ? Number(entry.score) : 0;
  document.getElementById("runSheetTitle").textContent = session.title;
  /* v99: what he actually did is editable — if life replaced the
     prescribed session (a friend's run, pickup soccer), he logs
     that against this day instead. */
  document.getElementById("runActual").value = entry ? (entry.detail || session.title) : session.title;
  document.getElementById("runPace").value = entry && entry.pace ? entry.pace : "";
  document.getElementById("runNote").value = entry && entry.note ? entry.note : "";
  paintScoreChips();
  sheet.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => sheet.classList.add("is-open")));
}
function closeRunSheet() {
  const sheet = document.getElementById("runSheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  setTimeout(() => { sheet.hidden = true; }, 190);
}
(function wireRunSheet() {
  const sheet = document.getElementById("runSheet");
  if (!sheet) return;
  document.getElementById("runCancel").addEventListener("click", closeRunSheet);
  sheet.addEventListener("click", (e) => { if (e.target === sheet) closeRunSheet(); });
  document.getElementById("runSave").addEventListener("click", () => {
    if (!runEditSession) return;
    const s = runEditSession;
    const note = document.getElementById("runNote").value.trim();
    const pace = document.getElementById("runPace").value.trim();
    const actual = document.getElementById("runActual").value.trim() || s.title;
    state.runLog = state.runLog || [];
    const entry = state.runLog.find((r) => r.sessionKey === s.key);
    if (entry) { entry.score = runEditScore || null; entry.note = note; entry.detail = actual; entry.pace = pace; }
    else state.runLog.push({ id: uid(), date: s.date || todayKey(), detail: actual, score: runEditScore || null, note, pace, sessionKey: s.key });
    save(); closeRunSheet(); renderHealth();
  });
})();

function renderWorkoutWeek() {
  const wk = document.getElementById("workoutWeek");
  if (!wk) return;
  wk.innerHTML = "";
  const order = [[2, "Tue"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
  order.forEach(([d, label]) => {
    const s = WORKOUT_ROUTINE[d];
    const block = el("div", "wo-day");
    block.appendChild(el("div", "wo-day-title", label + " — " + s.name));
    s.exercises.forEach((ex) => {
      block.appendChild(el("div", "wo-day-ex",
        ex.name + " · " + ex.sets + " × " + ex.reps));
    });
    wk.appendChild(block);
  });
  wk.appendChild(el("p", "wo-progress",
    "Double progression: top the rep range on every set → +5 lb upper / +10 lb lower next session. Straight sets only — no supersets. Cardio is separate: outdoor sessions live in the Cardio card (3×/week)."));
}

/* v123: macros for the day as three small rings (protein outside,
   carbs, fat inside) with the numbers stacked beside them. Protein
   comes from the protein log (meals + anything logged by hand);
   carbs and fat from the meals checked off. */
function renderMacroRings(done) {
  const host = document.getElementById("macroCard");
  if (!host) return;
  const t = (PLAN_DATA && PLAN_DATA.targets) || {};
  const day = (state.proteinLog && state.proteinLog[todayKey()]) || {};
  const protein = Object.values(day).reduce((s, v) => s + (Number(v) || 0), 0);
  const rows = [
    ["Protein", protein, state.proteinGoal || t.protein || 170, "#3346c8", 34],
    ["Carbs", Math.round(done.c || 0), t.carbs || 285, "#b4610c", 26],
    ["Fat", Math.round(done.f || 0), t.fat || 75, "#1d6b43", 18],
  ];
  let svg = '<svg aria-hidden="true" width="84" height="84" viewBox="0 0 84 84">';
  rows.forEach(([, v, g, col, r]) => {
    const C = 2 * Math.PI * r, pct = Math.max(0, Math.min(1, g ? v / g : 0));
    svg += '<circle cx="42" cy="42" r="' + r + '" fill="none" stroke="' + col + '" stroke-opacity=".14" stroke-width="7"/>';
    if (pct > 0) svg += '<circle cx="42" cy="42" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="7" stroke-linecap="round" stroke-dasharray="' + (C * pct).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 42 42)"/>';
  });
  svg += "</svg>";
  host.innerHTML = "";
  const ring = el("span", "h2-ring");
  ring.innerHTML = svg;
  host.appendChild(ring);
  const list = el("div", "h2-macro-rows");
  rows.forEach(([label, v, g, col]) => {
    const r = el("div", "h2-macro-row");
    const dot = el("i"); dot.style.background = col; r.appendChild(dot);
    r.appendChild(el("span", "h2-macro-label", label));
    const val = el("span", "h2-macro-val", String(v));
    val.appendChild(el("small", "", " / " + g + "g"));
    r.appendChild(val);
    list.appendChild(r);
  });
  host.appendChild(list);
  host.setAttribute("aria-label", rows.map(([l, v, g]) => l + " " + v + " of " + g + " grams").join(", "));
  host.setAttribute("role", "img");
}
/* v123: on coaching and rest days, show the next lifting session. */
function renderWorkoutNext(dow) {
  const host = document.getElementById("workoutNext");
  if (!host) return;
  host.innerHTML = "";
  if (WORKOUT_ROUTINE[dow] && dow !== 1 && dow !== 3) return;
  for (let i = 1; i <= 7; i++) {
    const d = (dow + i) % 7;
    const s = WORKOUT_ROUTINE[d];
    if (!s || d === 1 || d === 3) continue;
    const btn = el("button", "h2-next");
    btn.type = "button";
    const tx = el("span", "h2-next-txt");
    tx.appendChild(el("span", "h2-slot", i === 1 ? "TOMORROW" : new Date(Date.now() + i * 86400000).toLocaleDateString("en-US", { weekday: "long" }).toUpperCase()));
    tx.appendChild(el("span", "h2-next-title", s.name + " · " + s.exercises.length + " exercises"));
    btn.appendChild(tx);
    btn.addEventListener("click", () => { const t = document.getElementById("workoutWeekToggle"); const w = document.getElementById("workoutWeek"); if (t && w && w.hidden) t.click(); });
    host.appendChild(btn);
    break;
  }
}

function renderHealth() {
  // Meals are the same objects as Today's timeline meal rows -> fully synced.
  const meals = timelineFor(todayKey()).filter((i) => i.type === "meal");
  const list = document.getElementById("healthMeals");
  list.innerHTML = "";
  const key = todayKey();
  const planMeals = (typeof PLAN_DATA !== "undefined" && PLAN_DATA && Array.isArray(PLAN_DATA.meals)) ? PLAN_DATA.meals : null;
  const macroDone = { c: 0, f: 0 };
  if (planMeals) {
    // v52: visual meal cards. Each slot (breakfast / lunch / snack /
    // dinner / dessert) shows ONE active meal as a photo card; tap
    // Recipe for ingredients + steps, tap Swap to exchange it for
    // another meal that fits the same macros. Picks are per-day.
    state.planChecks = state.planChecks || {};
    state.planChecks[key] = state.planChecks[key] || {};
    const checks = state.planChecks[key];
    checks.picks = checks.picks || {};
    checks.doneSlots = checks.doneSlots || {};
    const mealByTitle = (t) => meals.find((m) => m.title === t);
    const SLOT_LABEL = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack", dessert: "Dessert" };
    const PROTEIN_LABELS = { breakfast: ["Breakfast"], lunch: ["Lunch"], dinner: ["Dinner", "Dinner \u00b7 Salmon", "Dinner \u00b7 Beef"], snack: ["Snack"], dessert: ["Dessert"] };
    const setSlotProtein = (slot, grams) => {
      state.proteinLog = state.proteinLog || {};
      state.proteinLog[key] = state.proteinLog[key] || {};
      (PROTEIN_LABELS[slot] || []).forEach((l) => { delete state.proteinLog[key][l]; });
      if (grams) state.proteinLog[key][SLOT_LABEL[slot]] = grams;
    };
    const slotKeys = [];
    planMeals.forEach((pm) => { if (!slotKeys.includes(pm.key)) slotKeys.push(pm.key); });
    slotKeys.forEach((slot) => {
      const defaults = planMeals.filter((x) => x.key === slot);
      const poolById = new Map();
      defaults.forEach((d) => {
        poolById.set(d.id, d);
        (d.alts || []).forEach((a) => { if (!poolById.has(a.id)) poolById.set(a.id, Object.assign({ key: slot }, a)); });
      });
      const pool = Array.from(poolById.values());
      let active = pool.find((m) => m.id === checks.picks[slot]) || defaults[0];
      if (slot === "dinner" && !checks.picks[slot] && checks.dinnerOption) {
        active = defaults.find((d) => d.option === checks.dinnerOption) || active;
      }
      let done;
      if (checks.doneSlots[slot] !== undefined) done = !!checks.doneSlots[slot];
      else if (slot === "breakfast" || slot === "lunch") done = !!((mealByTitle(SLOT_LABEL[slot]) || {}).done);
      else if (slot === "dinner") done = !!checks.dinnerOption && !!((mealByTitle("Dinner") || {}).done);
      else done = !!checks[slot];

      // v123: flat list row — photo, slot · time, title, protein,
      // round check. Tap the row to open the recipe; Swap meal inside.
      if (done) { macroDone.c += active.carbs || 0; macroDone.f += active.fat || 0; }
      const isOpen = openRecipeId === active.id || openSwapSlot === slot;
      const li = el("li", "h2-meal" + (done ? " is-done" : "") + (isOpen ? " is-open" : ""));
      li.id = "mealCard-" + slot; // v100: Hour by Hour meal rows scroll here
      const row = el("div", "h2-meal-row");
      const thumbSrc = (window.MEAL_IMGS && window.MEAL_IMGS[active.id]) || active.img;
      if (thumbSrc) {
        const im = document.createElement("img");
        im.src = thumbSrc; im.alt = ""; im.className = "h2-thumb"; im.loading = "lazy";
        im.addEventListener("error", () => im.classList.add("is-broken"));
        row.appendChild(im);
      } else row.appendChild(el("span", "h2-thumb is-broken"));
      const openBtn = el("button", "h2-meal-main");
      openBtn.type = "button";
      openBtn.setAttribute("aria-expanded", String(isOpen));
      const tl = mealByTitle(SLOT_LABEL[slot]);
      const when = tl && tl.time ? fmtTime(tl.time) : slot === "snack" ? "anytime" : slot === "dessert" ? "after dinner" : "";
      const txt = el("span", "h2-meal-txt");
      txt.appendChild(el("span", "h2-slot", SLOT_LABEL[slot].toUpperCase() + (when ? " · " + when : "")));
      txt.appendChild(el("span", "h2-meal-title", active.title));
      txt.appendChild(el("span", "h2-meal-sub", active.protein + "g protein" + (checks.picks[slot] ? " · swapped" : "")));
      openBtn.appendChild(txt);
      const chev = el("span", "h2-chev");
      chev.innerHTML = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
      openBtn.appendChild(chev);
      openBtn.addEventListener("click", () => {
        if (isOpen) { openRecipeId = null; openSwapSlot = null; }
        else { openRecipeId = active.id; openSwapSlot = null; }
        renderHealth();
      });
      row.appendChild(openBtn);
      const checkBtn = el("button", "h2-check" + (done ? " is-on" : ""));
      checkBtn.type = "button";
      checkBtn.setAttribute("aria-pressed", String(done));
      checkBtn.setAttribute("aria-label", (done ? "Eaten: " : "Mark eaten: ") + SLOT_LABEL[slot]);
      checkBtn.addEventListener("click", () => {
        const nowDone = !done;
        checks.doneSlots[slot] = nowDone;
        if (slot === "breakfast" || slot === "lunch" || slot === "dinner") {
          const tm = mealByTitle(SLOT_LABEL[slot]);
          if (tm) tm.done = nowDone;
        }
        setSlotProtein(slot, nowDone ? active.protein : 0);
        save(); renderHealth(); renderToday();
      });
      row.appendChild(checkBtn);
      li.appendChild(row);

      const body = el("div", "h2-meal-body");
      if (openSwapSlot === slot) {
        const head = el("div", "h2-swap-head");
        head.appendChild(el("span", "h2-label", "Swap for · same macro target"));
        const back = el("button", "h2-link", "Back to recipe");
        back.type = "button";
        back.addEventListener("click", () => { openSwapSlot = null; openRecipeId = active.id; renderHealth(); });
        head.appendChild(back);
        body.appendChild(head);
        const box = el("div", "h2-swaps");
        pool.filter((m) => m.id !== active.id).forEach((m) => {
          const r = el("div", "h2-swap");
          const src = (window.MEAL_IMGS && window.MEAL_IMGS[m.id]) || m.img;
          if (src) {
            const th = document.createElement("img");
            th.src = src; th.alt = ""; th.className = "h2-swap-thumb"; th.loading = "lazy";
            th.addEventListener("error", () => th.remove());
            r.appendChild(th);
          }
          const tx = el("span", "h2-swap-txt");
          tx.appendChild(el("span", "h2-swap-title", m.title));
          tx.appendChild(el("span", "h2-swap-sub", m.protein + "g protein · " + m.carbs + "g carbs · " + m.fat + "g fat"));
          r.appendChild(tx);
          const use = el("button", "h2-use", "Use");
          use.type = "button";
          use.setAttribute("aria-label", "Use " + m.title);
          use.addEventListener("click", () => {
            const isDefault = defaults.some((d) => d.id === m.id);
            if (isDefault) delete checks.picks[slot]; else checks.picks[slot] = m.id;
            if (slot === "dinner") { if (m.option) checks.dinnerOption = m.option; else delete checks.dinnerOption; }
            if (checks.doneSlots[slot]) setSlotProtein(slot, m.protein);
            openSwapSlot = null; openRecipeId = m.id;
            save(); renderHealth(); renderToday();
          });
          r.appendChild(use);
          box.appendChild(r);
        });
        body.appendChild(box);
      } else if (openRecipeId === active.id) {
        const chips = el("div", "h2-chips");
        [["protein", active.protein], ["carbs", active.carbs], ["fat", active.fat], ["fiber", active.fiber]].forEach(([k, v]) => {
          if (v !== undefined) chips.appendChild(el("span", "h2-chip", v + "g " + k));
        });
        body.appendChild(chips);
        if (active.recipe) {
          body.appendChild(el("div", "h2-label", "Ingredients"));
          const ul = el("ul", "h2-ingredients");
          String(active.recipe.ingredients || "").replace(/\s*\(see Recipes\)/i, "").split("·").map((x) => x.trim()).filter(Boolean)
            .forEach((x) => ul.appendChild(el("li", "", x)));
          body.appendChild(ul);
          body.appendChild(el("div", "h2-label", "How to make it"));
          const ol = el("ol", "h2-steps");
          String(active.recipe.steps || "").split(/(?<=\.)\s+(?=[A-Z])/).map((x) => x.trim()).filter(Boolean)
            .forEach((x) => ol.appendChild(el("li", "", x)));
          body.appendChild(ol);
        } else if (active.detail) {
          body.appendChild(el("p", "h2-meal-detail", active.detail));
        }
        const swap = el("button", "h2-swap-btn");
        swap.type = "button";
        swap.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg>';
        swap.appendChild(document.createTextNode("Swap meal"));
        swap.addEventListener("click", () => { openSwapSlot = slot; renderHealth(); });
        body.appendChild(swap);
      }
      if (isOpen) li.appendChild(body);
      list.appendChild(li);
    });
  } else {
    meals.forEach((m) => {
      const li = el("li");
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = m.done;
      cb.addEventListener("change", () => { m.done = cb.checked; save(); renderHealth(); renderToday(); });
      li.appendChild(cb);
      li.appendChild(el("span", "item-text" + (m.done ? " done" : ""), fmtTime(m.time) + " · " + m.title));
      list.appendChild(li);
    });
    // v50 fallback (no plan feed): manual per-meal protein grams.
    const dayProtein = (state.proteinLog && state.proteinLog[key]) || {};
    list.querySelectorAll("li").forEach((li, i) => {
      const m = meals[i];
      const inp = document.createElement("input");
      inp.type = "number"; inp.min = "0"; inp.inputMode = "numeric";
      inp.className = "protein-input";
      inp.placeholder = "g protein";
      inp.setAttribute("aria-label", "Protein grams for " + m.title);
      if (dayProtein[m.title]) inp.value = dayProtein[m.title];
      inp.addEventListener("change", () => {
        state.proteinLog = state.proteinLog || {};
        state.proteinLog[key] = state.proteinLog[key] || {};
        const v = parseInt(inp.value, 10);
        if (v > 0) state.proteinLog[key][m.title] = v; else delete state.proteinLog[key][m.title];
        save(); renderHealth();
      });
      li.appendChild(inp);
    });
  }
  const doneCount = meals.filter((m) => m.done).length;
  // v123: count every slot (5 with the plan), not just the 3 timeline meals
  const slotCount = planMeals ? document.querySelectorAll("#healthMeals .h2-meal").length : meals.length;
  const slotDone = planMeals ? document.querySelectorAll("#healthMeals .h2-meal.is-done").length : doneCount;
  document.getElementById("mealCount").textContent = slotDone + " of " + slotCount + " eaten";
  const hd = document.getElementById("healthDate");
  if (hd) hd.textContent = new Date().toLocaleDateString("en-US", { weekday: "long" }) + " · " + new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
  renderMacroRings(macroDone);
  renderPlanExtras();

  const dow = new Date().getDay();
  let workout = "Rest day";
  if (dow === 1 || dow === 3) workout = "Coaching night · practice 5:30–7pm counts as today's workout";
  else if (WORKOUT_ROUTINE[dow]) workout = WORKOUT_ROUTINE[dow].name + " day";
  document.getElementById("workoutToday").textContent = workout;
  const wpill = document.getElementById("workoutPill");
  if (wpill) wpill.textContent = (dow === 1 || dow === 3) ? "Coaching night" : (WORKOUT_ROUTINE[dow] ? WORKOUT_ROUTINE[dow].name : "Rest day");
  document.getElementById("workoutNote").value = state.workoutNote || "";
  // v65: isolated so a workout-card bug can never break the rest of
  // the Health tab (or app init) again — that is exactly what caused
  // the v64 meal-plan regression.
  try { renderWorkoutSession(dow); } catch (e) { /* workout card only */ }
  try { renderWorkoutNext(dow); } catch (e) { /* next-session row only */ }

  try { renderCardioPlan(); } catch (e) { /* cardio plan only */ }
  try { renderRunHistory(); } catch (e) { /* run history only */ }
  const cpill = document.getElementById("cardioPill");
  if (cpill) {
    if (state.runLog.length) {
      const last = state.runLog[state.runLog.length - 1];
      const d = new Date(last.date + "T12:00:00");
      cpill.textContent = "Last · " + (isNaN(d) ? last.date : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }));
    } else cpill.textContent = "";
  }

  renderSleepPreview();
  const spill = document.getElementById("sleepPill");
  if (spill) spill.textContent = SLEEP_DATA && SLEEP_DATA.score ? "Score " + SLEEP_DATA.score : "";

  const sleeps = document.getElementById("sleepLog");
  sleeps.innerHTML = "";
  if (!state.sleepLog.length) sleeps.appendChild(el("li", "run-empty", "No sleep logged yet."));
  state.sleepLog.slice().reverse().forEach((s) => sleeps.appendChild(el("li", "sleep-log-row", s.text)));
}

/* ---------- MONEY (v124: pay-period final mix) ----------
   Sean is paid every 2 weeks; the amount varies. He logs each
   paycheck (date + amount) and the split fills in from his rules:
   Spending (Chase + LAFCU) and Goals (Hayley + Italy) are fixed
   amounts, Invest is what's left — 80% VOO / 20% HYSA (+ Roth if he
   sets one). "Done · all moved" tucks the paycheck away; it lands in
   Paycheck history. Safe to spend and the charges follow the pay
   period (paid date → day before the next payday). The monthly
   report is spending only — no budget verdicts. */
function moneyNum(v) { const n = parseFloat(String(v).replace(/[$,\s]/g, "")); return isFinite(n) ? n : 0; }
function fmtMoney(n) { return (n < 0 ? "−$" : "$") + Math.round(Math.abs(n)).toLocaleString("en-US"); }
function fmtMoney2(n) { // $1,412.50 / $810
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
const M2_COL = { spend: "#3346c8", goals: "#7a4fd0", invest: "#1d7a45" };
const M2_CHEV = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
const M2_DOWN = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
const PAY_DAYS = 14;
function keyToDate(k) { const [y, m, d] = String(k).split("-").map(Number); return new Date(y, m - 1, d); }
function addDaysKey(k, n) { const d = keyToDate(k); d.setDate(d.getDate() + n); return dateKey(d); }
function daysBetween(a, b) { return Math.round((keyToDate(b) - keyToDate(a)) / 86400000); }
function shortDate(k, opts) { return keyToDate(k).toLocaleDateString("en-US", opts || { month: "short", day: "numeric" }); }
function moneyPaychecks() {
  state.money.paychecks = state.money.paychecks || [];
  return state.money.paychecks.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
function latestPaycheck() { return moneyPaychecks()[0] || null; }
/* the split for an amount, from the standing rules */
function splitFor(amount) {
  const a = state.money.alloc || { hayley: 50, italy: 50, chase: 150, lafcu: 150 };
  const pct = state.money.investPct || { voo: 80, hysa: 20 };
  const roth = moneyNum((state.money.allocInvest || {}).roth || 0);
  const fixed = moneyNum(a.chase) + moneyNum(a.lafcu) + moneyNum(a.hayley) + moneyNum(a.italy);
  const left = Math.max(0, amount - fixed - roth);
  const r2 = (n) => Math.round(n * 100) / 100;
  const voo = r2(left * (pct.voo / 100));
  return { chase: moneyNum(a.chase), lafcu: moneyNum(a.lafcu), hayley: moneyNum(a.hayley), italy: moneyNum(a.italy),
    voo, hysa: r2(left - voo), roth };
}
function splitGroups(sp) {
  return {
    spend: (sp.chase || 0) + (sp.lafcu || 0),
    goals: (sp.hayley || 0) + (sp.italy || 0),
    invest: (sp.voo || 0) + (sp.hysa || 0) + (sp.roth || 0),
  };
}
/* the current pay period: from the latest paycheck to the day before
   the next payday. Before any paycheck is logged, a rolling 14 days. */
function payPeriod() {
  const pc = latestPaycheck();
  const today = todayKey();
  if (pc) {
    let start = pc.date;
    // if a payday passed with no paycheck logged, roll the period on
    while (addDaysKey(start, PAY_DAYS) <= today) start = addDaysKey(start, PAY_DAYS);
    return { start, end: addDaysKey(start, PAY_DAYS - 1), next: addDaysKey(start, PAY_DAYS), pc, rolled: start !== pc.date };
  }
  return { start: addDaysKey(today, -(PAY_DAYS - 1)), end: today, next: null, pc: null, rolled: false };
}
function allSpendTxns() {
  const seen = new Set(), out = [];
  const add = (t) => {
    const k = [t.date, t.merchant, t.amount, t.source].join("|");
    if (seen.has(k)) return; seen.add(k); out.push(t);
  };
  if (SPEND_DATA) {
    (SPEND_DATA.transactions || []).forEach(add);
    (SPEND_DATA.months || []).forEach((m) => (m.transactions || []).forEach(add));
  }
  return out;
}
let SPEND_DATA = null;
function spendSummary() {
  const per = payPeriod();
  const sp = per.pc && !per.rolled ? per.pc.split : splitFor(0);
  const budget = (sp.chase || 0) + (sp.lafcu || 0);
  const txns = allSpendTxns().filter((t) => String(t.date) >= per.start && String(t.date) <= per.end);
  const spent = txns.reduce((a, t) => a + (Number(t.amount) || 0), 0);
  return { budget, spent, remaining: budget - spent, txns, per };
}
/* v116: Day Score money view — unchanged rule (month, full marks at or under). */
function moneyScoreSummary() {
  const now = new Date();
  const key = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  const months = (SPEND_DATA && Array.isArray(SPEND_DATA.months)) ? SPEND_DATA.months : [];
  const m = months.find((x) => x.month === key);
  if (m && Number(m.budget) > 0) {
    const budget = Number(m.budget) || 0, spent = Number(m.spent) || 0;
    return { budget, spent, remaining: budget - spent, monthly: true,
      pct: spent <= budget ? 100 : Math.round(budget / spent * 100) };
  }
  const sp = spendSummary();
  return { budget: sp.budget, spent: sp.spent, remaining: sp.remaining, monthly: false,
    pct: sp.budget <= 0 ? 100 : (sp.spent <= sp.budget ? 100 : Math.round(sp.budget / sp.spent * 100)) };
}
async function loadSpendFeed() {
  try {
    const res = await fetch("spend.json?ts=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    const d = await decryptFeedJson(await res.json());
    if (d) { SPEND_DATA = d; renderMoney(); renderToday(); }
  } catch (e) { /* no feed yet — the card shows its empty state */ }
}

function m2Svg(html) { const s = el("span", "m2-ico"); s.innerHTML = html; return s; }
function renderSafeCard(sp) {
  const host = document.getElementById("mSafe");
  host.innerHTML = "";
  const per = sp.per;
  const today = todayKey();
  const elapsed = Math.min(PAY_DAYS, Math.max(1, daysBetween(per.start, today) + 1));
  const daysLeft = Math.max(1, daysBetween(today, per.end) + 1);
  const pace = sp.budget * elapsed / PAY_DAYS;
  const top = el("div", "m2-safe-top");
  const left = el("div");
  left.appendChild(el("div", "m2-eyebrow", "SAFE TO SPEND"));
  left.appendChild(el("div", "m2-big" + (sp.remaining < 0 ? " is-over" : ""), fmtMoney(sp.remaining)));
  left.appendChild(el("div", "m2-sub", (sp.remaining < 0 ? "over " : "left of ") + fmtMoney(sp.budget) + " · " + fmtMoney(sp.spent) + " spent"));
  top.appendChild(left);
  const right = el("div", "m2-safe-right");
  const perDay = Math.max(0, sp.remaining) / daysLeft;
  if (per.pc) {
    right.appendChild(el("div", "m2-perday" + (sp.remaining < 0 ? " is-over" : ""), fmtMoney(perDay)));
    right.appendChild(el("div", "m2-sub", "a day to stay on track"));
    top.appendChild(right);
  }
  host.appendChild(top);
  // cumulative spend line vs an even pace (dashed)
  const W = 318, H = 70, budget = Math.max(sp.budget, sp.spent, 1);
  const X = (d) => (d / PAY_DAYS * W).toFixed(1), Y = (v) => (H - 6 - (v / budget) * (H - 14)).toFixed(1);
  const byDay = new Array(PAY_DAYS).fill(0);
  sp.txns.forEach((t) => { const i = daysBetween(per.start, String(t.date)); if (i >= 0 && i < PAY_DAYS) byDay[i] += Number(t.amount) || 0; });
  let cum = 0; const pts = [X(0) + "," + Y(0)];
  for (let i = 0; i < elapsed; i++) { cum += byDay[i]; pts.push(X(i + 1) + "," + Y(cum)); }
  const last = pts[pts.length - 1].split(",");
  const chart = el("div", "m2-chart");
  chart.innerHTML = '<svg aria-hidden="true" width="100%" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none"><polyline points="' + X(0) + "," + Y(0) + " " + X(PAY_DAYS) + "," + Y(sp.budget) + '" fill="none" stroke="#c9cde0" stroke-width="1.5" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/><polyline points="' + pts.join(" ") + '" fill="none" stroke="' + (sp.remaining < 0 ? "#b3261e" : "#3346c8") + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg><span class="m2-dot" style="left:' + (last[0] / W * 100) + "%;top:" + last[1] + 'px"></span>';
  host.appendChild(chart);
  const foot = el("div", "m2-safe-foot");
  foot.appendChild(el("span", "", shortDate(per.start)));
  let verdict, cls;
  if (!per.pc) { verdict = "Add a paycheck to start"; cls = ""; }
  else if (sp.spent > sp.budget) { verdict = "Over by " + fmtMoney(sp.spent - sp.budget); cls = "is-over"; }
  else if (sp.spent <= pace) { verdict = "On track · " + fmtMoney(pace - sp.spent) + " under pace"; cls = "is-good"; }
  else { verdict = fmtMoney(sp.spent - pace) + " ahead of pace"; cls = "is-warn"; }
  foot.appendChild(el("span", "m2-verdict " + cls, verdict));
  foot.appendChild(el("span", "", shortDate(per.end)));
  host.appendChild(foot);
}
let mChargesAll = false;
function renderCharges(sp) {
  const host = document.getElementById("mCharges");
  host.innerHTML = "";
  const tx = sp.txns.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!tx.length) { host.appendChild(el("div", "c2-empty", SPEND_DATA ? "No charges yet this pay period." : "Charges show up here from your Chase and LAFCU alert emails.")); return; }
  const ICON = {
    cart: '<path d="M3 4h2l2 11h11l2-8H7"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
    fuel: '<path d="M5 20V5a1 1 0 011-1h7a1 1 0 011 1v15M4 20h11M14 9h2l2 2v6a1.5 1.5 0 003 0V9l-3-3"/>',
    food: '<path d="M7 3v8M5 3v5a2 2 0 004 0V3M7 11v10M16 3c-1.5 1-2.5 3-2.5 6s1 4 2.5 4v8"/>',
    bag: '<path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 016 0v2"/>',
    card: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/>',
  };
  const kindOf = (c) => { c = String(c || "").toLowerCase();
    if (/grocer/.test(c)) return ["cart", "#fdeee3", "#a3470f"];
    if (/gas|fuel|auto|transport/.test(c)) return ["fuel", "#e7e9f7", "#2a3aa8"];
    if (/eat|food|dining|restaurant|coffee/.test(c)) return ["food", "#e3f3ea", "#1d6b43"];
    if (/shop/.test(c)) return ["bag", "#f0eafb", "#6d3fc0"];
    return ["card", "#eef0f4", "#3a4152"]; };
  const today = todayKey();
  tx.slice(0, mChargesAll ? tx.length : 3).forEach((t) => {
    const row = el("div", "m2-charge");
    const [ic, bg, fg] = kindOf(t.category);
    const i = m2Svg('<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICON[ic] + "</svg>");
    i.style.background = bg; i.style.color = fg;
    row.appendChild(i);
    const tx2 = el("span", "c2-main");
    tx2.appendChild(el("span", "c2-name", t.merchant || t.category || "Charge"));
    const k = String(t.date), diff = daysBetween(k, today);
    const when = diff === 0 ? "Today" : diff === 1 ? "Yesterday" : diff < 7 ? keyToDate(k).toLocaleDateString("en-US", { weekday: "short" }) : shortDate(k);
    tx2.appendChild(el("span", "c2-detail", [when, t.source].filter(Boolean).join(" · ")));
    row.appendChild(tx2);
    row.appendChild(el("span", "m2-amt", "−" + fmtMoneyCents(t.amount)));
    host.appendChild(row);
  });
  if (tx.length > 3) {
    const more = el("button", "c2-more", mChargesAll ? "Show fewer" : "See all " + tx.length);
    more.type = "button";
    more.addEventListener("click", () => { mChargesAll = !mChargesAll; renderMoney(); });
    host.appendChild(more);
  }
}
let mOpenGroup = null;
function renderPaycheck(per) {
  const host = document.getElementById("mPaycheck");
  const where = document.getElementById("mWhere");
  host.innerHTML = ""; where.innerHTML = ""; where.hidden = true;
  const pc = per.pc;
  const today = todayKey();
  const head = el("div", "c2-sec-head c2-sec-head-center");
  head.appendChild(el("h3", "", pc && !pc.done && !per.rolled ? "This paycheck" : "Paycheck"));
  host.appendChild(head);
  const card = el("div", "c2-card");
  host.appendChild(card);
  const addBtn = (label, primary) => {
    const b = el("button", primary ? "m2-add-primary" : "c2-more m2-add-row");
    b.type = "button";
    b.innerHTML = primary ? "" : '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
    b.appendChild(document.createTextNode(label));
    b.addEventListener("click", () => openPaySheet(null));
    return b;
  };
  // A) no paycheck yet, or a new payday has arrived → ask for it
  if (!pc || per.rolled || (pc.done && today >= addDaysKey(pc.date, PAY_DAYS))) {
    const row = el("div", "m2-pc-row");
    const cal = el("span", "m2-cal is-green");
    const dk = per.rolled ? per.start : (pc ? addDaysKey(pc.date, PAY_DAYS) : today);
    cal.appendChild(el("b", "", shortDate(dk, { month: "short" }).toUpperCase()));
    cal.appendChild(el("span", "", String(keyToDate(dk).getDate())));
    row.appendChild(cal);
    const t = el("span", "c2-main");
    t.appendChild(el("span", "c2-name", pc ? (dk === today ? "Payday today" : "Payday · " + shortDate(dk, { weekday: "short", month: "short", day: "numeric" })) : "Log a paycheck"));
    t.appendChild(el("span", "c2-detail", "Pay date + amount"));
    row.appendChild(t);
    row.appendChild(addBtn("Add paycheck", true));
    card.appendChild(row);
    return;
  }
  // B) handled → small row + Add paycheck
  if (pc.done) {
    const row = el("div", "m2-pc-row");
    const ok = el("span", "m2-ok");
    ok.innerHTML = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L19 7"/></svg>';
    row.appendChild(ok);
    const t = el("span", "c2-main");
    t.appendChild(el("span", "c2-name", shortDate(pc.date) + " paycheck · handled"));
    t.appendChild(el("span", "c2-detail", fmtMoney2(pc.amount) + " · next payday " + shortDate(per.next, { weekday: "short", month: "short", day: "numeric" })));
    row.appendChild(t);
    card.appendChild(row);
    card.appendChild(addBtn("Add paycheck", false));
    return;
  }
  // C) entered, not done → paycheck card + Where it goes + Done
  const row = el("button", "m2-pc-row m2-pc-btn");
  row.type = "button";
  row.setAttribute("aria-label", "Edit paycheck");
  const cal = el("span", "m2-cal is-green");
  cal.appendChild(el("b", "", shortDate(pc.date, { month: "short" }).toUpperCase()));
  cal.appendChild(el("span", "", String(keyToDate(pc.date).getDate())));
  row.appendChild(cal);
  const t = el("span", "c2-main");
  t.appendChild(el("span", "c2-name", fmtMoney2(pc.amount) + " · Satwic"));
  t.appendChild(el("span", "c2-detail", "Paid " + shortDate(pc.date, { weekday: "short", month: "short", day: "numeric" })));
  row.appendChild(t);
  row.appendChild(el("span", "m2-edit", "Edit"));
  row.addEventListener("click", () => openPaySheet(pc));
  card.appendChild(row);
  const nx = el("div", "m2-next");
  const dl = daysBetween(today, per.next);
  nx.appendChild(el("span", "", "Next payday " + shortDate(per.next, { weekday: "short", month: "short", day: "numeric" }) + (dl > 0 ? " · in " + dl + (dl === 1 ? " day" : " days") : "")));
  card.appendChild(nx);

  where.hidden = false;
  const wh = el("div", "c2-sec-head c2-sec-head-center");
  wh.appendChild(el("h3", "", "Where it goes"));
  wh.appendChild(el("span", "c2-count", "Tap to adjust"));
  where.appendChild(wh);
  const wc = el("div", "c2-card");
  where.appendChild(wc);
  const g = splitGroups(pc.split);
  const top = el("div", "m2-where-top");
  top.appendChild(el("div", "m2-where-label", "From this " + fmtMoney2(pc.amount) + " paycheck"));
  const bar = el("div", "m2-bar");
  ["spend", "goals", "invest"].forEach((k) => { const s = el("span"); s.style.flex = String(Math.max(0.0001, g[k])); s.style.background = M2_COL[k]; bar.appendChild(s); });
  top.appendChild(bar);
  wc.appendChild(top);
  const GROUPS = [
    ["spend", "Spending", "Chase + LAFCU", [["chase", "Chase checking"], ["lafcu", "LAFCU checking"]]],
    ["goals", "Goals", "Hayley + Italy", [["hayley", "Hayley fund"], ["italy", "Italy fund"]]],
    ["invest", "Invest", "VOO · HYSA · Roth IRA", [["voo", "VOO"], ["hysa", "HYSA"], ["roth", "Roth IRA"]]],
  ];
  GROUPS.forEach(([k, name, sub, parts]) => {
    const open = mOpenGroup === k;
    const b = el("button", "m2-group" + (open ? " is-open" : ""));
    b.type = "button";
    b.setAttribute("aria-expanded", String(open));
    const dot = el("i"); dot.style.background = M2_COL[k]; b.appendChild(dot);
    const tx = el("span", "c2-main");
    tx.appendChild(el("span", "c2-name", name));
    tx.appendChild(el("span", "c2-detail", sub));
    b.appendChild(tx);
    b.appendChild(el("span", "m2-group-amt", fmtMoney2(g[k])));
    const ch = el("span", "h2-chev"); ch.innerHTML = M2_DOWN; b.appendChild(ch);
    b.addEventListener("click", () => { mOpenGroup = open ? null : k; renderMoney(); });
    wc.appendChild(b);
    if (open) {
      const box = el("div", "m2-parts");
      parts.forEach(([pk, label]) => {
        const r = el("label", "m2-part");
        const nm = el("span", "m2-part-name", label);
        if (k === "invest" && pk !== "roth") {
          const pct = (state.money.investPct || { voo: 80, hysa: 20 })[pk];
          nm.appendChild(el("small", "", " · " + pct + "% of leftover"));
        }
        r.appendChild(nm);
        const wrap = el("span", "m2-part-input");
        wrap.appendChild(el("i", "", "$"));
        const inp = document.createElement("input");
        inp.type = "text"; inp.inputMode = "decimal";
        const pv = Math.round((pc.split[pk] || 0) * 100) / 100;
        inp.value = pv % 1 ? pv.toFixed(2) : String(pv);
        inp.setAttribute("aria-label", label + " amount");
        inp.addEventListener("change", () => {
          const v = moneyNum(inp.value);
          pc.split[pk] = v;
          // spending and goals are standing rules → carry to future paychecks
          if (["chase", "lafcu", "hayley", "italy"].includes(pk)) state.money.alloc[pk] = v;
          if (pk === "roth") { state.money.allocInvest = state.money.allocInvest || {}; state.money.allocInvest.roth = v; }
          save(); renderMoney();
        });
        wrap.appendChild(inp);
        r.appendChild(wrap);
        box.appendChild(r);
      });
      if (k === "invest") box.appendChild(el("div", "m2-note", "Investments split what's left after spending and goals"));
      wc.appendChild(box);
    }
  });
  const foot = el("div", "m2-done-wrap");
  const done = el("button", "m2-done");
  done.type = "button";
  done.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L19 7"/></svg>';
  done.appendChild(document.createTextNode("Done · all moved"));
  done.addEventListener("click", () => { pc.done = true; pc.doneAt = todayKey(); mOpenGroup = null; save(); renderMoney(); });
  foot.appendChild(done);
  foot.appendChild(el("div", "m2-note", "Tap once you've moved the money. This paycheck tucks away into Paycheck history."));
  wc.appendChild(foot);
}

/* add / edit paycheck sheet */
let payEditTarget = null;
function syncPaySheet() {
  const amt = moneyNum(document.getElementById("payAmount").value);
  const dv = document.getElementById("payDate").value;
  document.getElementById("payDateText").textContent = dv ? shortDate(dv, { weekday: "short", month: "short", day: "numeric" }) : "";
  const host = document.getElementById("paySplit");
  host.innerHTML = "";
  const g = splitGroups(splitFor(amt));
  const bar = el("div", "m2-bar");
  ["spend", "goals", "invest"].forEach((k) => { const s = el("span"); s.style.flex = String(Math.max(0.0001, amt ? g[k] : 1)); s.style.background = M2_COL[k]; if (!amt) s.style.opacity = ".25"; bar.appendChild(s); });
  host.appendChild(bar);
  [["spend", "Spending"], ["goals", "Goals"], ["invest", "Invest"]].forEach(([k, n]) => {
    const r = el("div", "m2-legend-row");
    const i = el("i"); i.style.background = M2_COL[k]; r.appendChild(i);
    r.appendChild(el("span", "", n));
    r.appendChild(el("b", "", amt ? fmtMoney2(g[k]) : "—"));
    host.appendChild(r);
  });
  document.getElementById("paySave").disabled = !(amt > 0 && dv);
}
function openPaySheet(pc) {
  payEditTarget = pc;
  document.getElementById("payAddTitle").textContent = pc ? "Edit paycheck" : "Add paycheck";
  document.getElementById("payAmount").value = pc ? String(pc.amount) : "";
  document.getElementById("payDate").value = pc ? pc.date : todayKey();
  syncPaySheet();
  calOpenSheet("payAddSheet");
  setTimeout(() => { try { document.getElementById("payAmount").focus({ preventScroll: true }); } catch (e) {} }, 220);
}
(function wirePaySheet() {
  if (!document.getElementById("payForm")) return;
  ["payAmount", "payDate"].forEach((id) => {
    document.getElementById(id).addEventListener("input", syncPaySheet);
    document.getElementById(id).addEventListener("change", syncPaySheet);
  });
  document.getElementById("payCancel").addEventListener("click", () => calCloseSheet("payAddSheet"));
  document.getElementById("payAddSheet").addEventListener("click", (e) => { if (e.target.id === "payAddSheet") calCloseSheet("payAddSheet"); });
  document.getElementById("payForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const amount = moneyNum(document.getElementById("payAmount").value);
    const date = document.getElementById("payDate").value;
    if (!(amount > 0) || !date) return;
    state.money.paychecks = state.money.paychecks || [];
    if (payEditTarget) {
      payEditTarget.amount = amount; payEditTarget.date = date; payEditTarget.split = splitFor(amount);
    } else {
      state.money.paychecks.push({ id: uid(), date, amount, split: splitFor(amount), done: false });
    }
    state.money.income = amount; // legacy field other code may read
    save(); calCloseSheet("payAddSheet"); renderMoney();
  });
  document.getElementById("mReportOpen").addEventListener("click", () => openMoneyPage("report"));
  document.getElementById("mHistoryOpen").addEventListener("click", () => openMoneyPage("history"));
  document.getElementById("mPageBack").addEventListener("click", closeMoneyPage);
})();

function renderMoney() {
  if (!document.getElementById("mSafe")) return;
  state.money.alloc = state.money.alloc || { hayley: 50, italy: 50, chase: 150, lafcu: 150 };
  const sp = spendSummary();
  const per = sp.per;
  const sub = document.getElementById("moneySub");
  if (per.next) {
    const dl = daysBetween(todayKey(), per.next);
    sub.textContent = dl <= 0 ? "Payday today" : "Payday in " + dl + (dl === 1 ? " day" : " days");
  } else sub.textContent = new Date().toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  renderSafeCard(sp);
  renderCharges(sp);
  renderPaycheck(per);
  // report rows
  const months = (SPEND_DATA && SPEND_DATA.months) || [];
  const nowKey = todayKey().slice(0, 7);
  const cur = months.find((m) => m.month === nowKey);
  document.getElementById("mReportTitle").textContent = keyToDate(nowKey + "-01").toLocaleDateString("en-US", { month: "long" });
  const ntx = cur && Array.isArray(cur.transactions) ? cur.transactions.length : 0;
  document.getElementById("mReportSub").textContent = cur ? "Spent this month" + (ntx ? " · " + ntx + " charges" : "") : "Monthly report";
  document.getElementById("mReportVal").textContent = cur ? fmtMoney(Number(cur.spent) || 0) : "";
  const n = (state.money.paychecks || []).length;
  document.getElementById("mHistorySub").textContent = "Where each paycheck went" + (n ? " · " + n + (n === 1 ? " paycheck" : " paychecks") : "");
  const pg = document.getElementById("mPage");
  if (pg && !pg.hidden) renderMoneyPage();
}

/* report pages (full screen) */
let mPageKind = null, mReportMonth = null, mReportCat = null, mHistOpen = null;
function openMoneyPage(kind) {
  mPageKind = kind; mReportMonth = null; mReportCat = null; mHistOpen = null;
  const pg = document.getElementById("mPage");
  pg.hidden = false; pg.scrollTop = 0;
  document.body.classList.add("m2-page-open");
  renderMoneyPage();
  requestAnimationFrame(() => pg.classList.add("is-open"));
}
function closeMoneyPage() {
  const pg = document.getElementById("mPage");
  pg.classList.remove("is-open");
  document.body.classList.remove("m2-page-open");
  setTimeout(() => { pg.hidden = true; }, 180);
}
const CAT_COLS = ["#a3470f", "#2a3aa8", "#1d6b43", "#7a4fd0", "#b4610c", "#0e7490", "#9d174d", "#4b5563"];
function renderMoneyPage() {
  const body = document.getElementById("mPageBody");
  body.innerHTML = "";
  const sub = document.getElementById("mPageSub"), title = document.getElementById("mPageTitle");
  if (mPageKind === "history") {
    sub.textContent = "Where each paycheck went";
    title.textContent = "Paycheck history";
    const list = moneyPaychecks();
    if (!list.length) { body.appendChild(el("div", "c2-card c2-empty", "Your paychecks show up here once you add them.")); return; }
    const recent = list.slice(0, 4);
    const tot = recent.reduce((a, p) => { const g = splitGroups(p.split); a.paid += p.amount; a.inv += g.invest; a.goals += g.goals; return a; }, { paid: 0, inv: 0, goals: 0 });
    const s1 = el("div", "c2-section");
    const h1 = el("div", "c2-sec-head c2-sec-head-center"); h1.appendChild(el("h3", "", "Last " + recent.length + (recent.length === 1 ? " paycheck" : " paychecks"))); s1.appendChild(h1);
    const totals = el("div", "c2-card m2-totals");
    [["Paid", tot.paid], ["Invested", tot.inv], ["To goals", tot.goals]].forEach(([n, v]) => { const d = el("div"); d.appendChild(el("span", "", n)); d.appendChild(el("b", "", fmtMoney2(v))); totals.appendChild(d); });
    s1.appendChild(totals); body.appendChild(s1);
    const s2 = el("div", "c2-section");
    const h2 = el("div", "c2-sec-head c2-sec-head-center"); h2.appendChild(el("h3", "", "Each paycheck"));
    const leg = el("span", "m2-legend");
    [["spend", "Spending"], ["goals", "Goals"], ["invest", "Invest"]].forEach(([k, n]) => { const s = el("span"); const i = el("i"); i.style.background = M2_COL[k]; s.appendChild(i); s.appendChild(document.createTextNode(n)); leg.appendChild(s); });
    h2.appendChild(leg); s2.appendChild(h2);
    const card = el("div", "c2-card"); s2.appendChild(card);
    list.forEach((p) => {
      const open = mHistOpen === p.id;
      const g = splitGroups(p.split);
      const b = el("button", "m2-hist" + (open ? " is-open" : ""));
      b.type = "button"; b.setAttribute("aria-expanded", String(open));
      const line = el("span", "m2-hist-line");
      const tx = el("span", "c2-main");
      tx.appendChild(el("span", "c2-name", shortDate(p.date) + " paycheck"));
      tx.appendChild(el("span", "c2-detail", p.done ? "Invested " + fmtMoney2(g.invest) : "Not marked done yet"));
      line.appendChild(tx);
      line.appendChild(el("span", "m2-group-amt", fmtMoney2(p.amount)));
      const ch = el("span", "c2-past-chev"); ch.innerHTML = M2_CHEV; line.appendChild(ch);
      b.appendChild(line);
      const bar = el("span", "m2-bar m2-bar-sm");
      ["spend", "goals", "invest"].forEach((k) => { const s = el("span"); s.style.flex = String(Math.max(0.0001, g[k])); s.style.background = M2_COL[k]; bar.appendChild(s); });
      b.appendChild(bar);
      b.addEventListener("click", () => { mHistOpen = open ? null : p.id; renderMoneyPage(); });
      card.appendChild(b);
      if (open) {
        const box = el("div", "m2-hist-detail");
        [["chase", "Chase checking", "spend"], ["lafcu", "LAFCU checking", "spend"], ["hayley", "Hayley fund", "goals"], ["italy", "Italy fund", "goals"], ["voo", "VOO", "invest"], ["hysa", "HYSA", "invest"], ["roth", "Roth IRA", "invest"]].forEach(([k, n, grp]) => {
          const r = el("div", "m2-legend-row");
          const i = el("i"); i.style.background = M2_COL[grp]; i.style.borderRadius = "50%"; r.appendChild(i);
          r.appendChild(el("span", "", n));
          r.appendChild(el("b", "", fmtMoney2(p.split[k] || 0)));
          box.appendChild(r);
        });
        if (p.doneAt) box.appendChild(el("div", "m2-note", "Marked done " + shortDate(p.doneAt)));
        const del = el("button", "m2-del-pc", "Delete this paycheck");
        del.type = "button";
        del.addEventListener("click", () => {
          if (!confirm("Delete the " + shortDate(p.date) + " paycheck?")) return;
          state.money.paychecks = state.money.paychecks.filter((x) => x.id !== p.id);
          save(); renderMoney(); renderMoneyPage();
        });
        box.appendChild(del);
        card.appendChild(box);
      }
    });
    body.appendChild(s2);
    return;
  }
  // monthly report — spending only
  const months = ((SPEND_DATA && SPEND_DATA.months) || []).slice().sort((a, b) => String(b.month).localeCompare(String(a.month)));
  const nowKey = todayKey().slice(0, 7);
  const m = months.find((x) => x.month === (mReportMonth || nowKey)) || months[0];
  sub.textContent = "Monthly report";
  if (!m) { title.textContent = keyToDate(nowKey + "-01").toLocaleDateString("en-US", { month: "long", year: "numeric" }); body.appendChild(el("div", "c2-card c2-empty", "Your first report builds itself as charges come in.")); return; }
  title.textContent = keyToDate(m.month + "-01").toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const spent = Number(m.spent) || 0;
  let cats = Object.entries(m.byCategory || {}).map(([k, v]) => [k, Number(v) || 0]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const txns = Array.isArray(m.transactions) ? m.transactions : [];
  if (!cats.length && txns.length) {
    const agg = {}; txns.forEach((t) => { const c = t.category || "Other"; agg[c] = (agg[c] || 0) + (Number(t.amount) || 0); });
    cats = Object.entries(agg).sort((a, b) => b[1] - a[1]);
  }
  const top = el("div", "c2-card m2-report-top");
  const R = 46, C = 2 * Math.PI * R; let off = 0, segs = "";
  const total = cats.reduce((a, [, v]) => a + v, 0) || 1;
  cats.forEach(([, v], i) => { const L = C * v / total; segs += '<circle cx="60" cy="60" r="' + R + '" fill="none" stroke="' + CAT_COLS[i % CAT_COLS.length] + '" stroke-width="16" stroke-dasharray="' + Math.max(0, L - 2).toFixed(1) + " " + C.toFixed(1) + '" stroke-dashoffset="' + (-off).toFixed(1) + '" transform="rotate(-90 60 60)"/>'; off += L; });
  if (!cats.length) segs = '<circle cx="60" cy="60" r="' + R + '" fill="none" stroke="#eceef3" stroke-width="16"/>';
  const donut = el("span", "m2-donut");
  donut.innerHTML = '<svg aria-hidden="true" width="120" height="120" viewBox="0 0 120 120">' + segs + "</svg>";
  const mid = el("span", "m2-donut-mid"); mid.appendChild(el("b", "", fmtMoney(spent))); mid.appendChild(el("span", "", "spent")); donut.appendChild(mid);
  top.appendChild(donut);
  const tt = el("div", "m2-report-txt");
  tt.appendChild(el("span", "m2-sub", "Spent in " + keyToDate(m.month + "-01").toLocaleDateString("en-US", { month: "long" })));
  tt.appendChild(el("b", "", fmtMoneyCents(spent)));
  if (txns.length) tt.appendChild(el("span", "m2-sub", txns.length + " charges"));
  top.appendChild(tt);
  body.appendChild(top);
  if (cats.length) {
    const s = el("div", "c2-section");
    const h = el("div", "c2-sec-head c2-sec-head-center"); h.appendChild(el("h3", "", "Where it went"));
    if (txns.length) h.appendChild(el("span", "c2-count", "Tap a category"));
    s.appendChild(h);
    const card = el("div", "c2-card");
    const maxV = cats[0][1];
    cats.forEach(([name, v], i) => {
      const col = CAT_COLS[i % CAT_COLS.length];
      const open = mReportCat === name;
      const b = el(txns.length ? "button" : "div", "m2-cat" + (open ? " is-open" : ""));
      if (txns.length) { b.type = "button"; b.setAttribute("aria-expanded", String(open)); b.addEventListener("click", () => { mReportCat = open ? null : name; renderMoneyPage(); }); }
      const line = el("span", "m2-cat-line");
      const dot = el("i"); dot.style.background = col; line.appendChild(dot);
      line.appendChild(el("span", "m2-cat-name", name));
      line.appendChild(el("b", "", fmtMoneyCents(v)));
      line.appendChild(el("span", "m2-cat-pct", Math.round(v / total * 100) + "%"));
      if (txns.length) { const ch = el("span", "c2-past-chev"); ch.innerHTML = M2_CHEV; line.appendChild(ch); }
      b.appendChild(line);
      const bar = el("span", "m2-cat-bar"); const f = el("span"); f.style.width = (v / maxV * 100) + "%"; f.style.background = col; bar.appendChild(f); b.appendChild(bar);
      card.appendChild(b);
      if (open) {
        const box = el("div", "m2-cat-txns");
        txns.filter((t) => (t.category || "Other") === name).sort((a, b2) => String(b2.date).localeCompare(String(a.date))).forEach((t) => {
          const r = el("div", "m2-cat-txn");
          const tx = el("span", "c2-main");
          tx.appendChild(el("span", "c2-name", t.merchant || "Charge"));
          tx.appendChild(el("span", "c2-detail", [t.source, t.date ? shortDate(String(t.date)) : ""].filter(Boolean).join(" · ")));
          r.appendChild(tx);
          r.appendChild(el("span", "m2-amt", "−" + fmtMoneyCents(t.amount)));
          box.appendChild(r);
        });
        card.appendChild(box);
      }
    });
    s.appendChild(card);
    body.appendChild(s);
  }
  const others = months.filter((x) => x.month !== m.month).slice(0, 6);
  if (others.length) {
    const s = el("div", "c2-section");
    const h = el("div", "c2-sec-head c2-sec-head-center"); h.appendChild(el("h3", "", "Other months")); s.appendChild(h);
    const card = el("div", "c2-card");
    others.forEach((x) => {
      const b = el("button", "m2-link-row");
      b.type = "button";
      const tx = el("span", "m2-lr-txt"); tx.appendChild(el("b", "", keyToDate(x.month + "-01").toLocaleDateString("en-US", { month: "long", year: "numeric" }))); b.appendChild(tx);
      b.appendChild(el("span", "m2-lr-val", fmtMoney(Number(x.spent) || 0)));
      const ch = el("span", "c2-past-chev"); ch.innerHTML = M2_CHEV; b.appendChild(ch);
      b.addEventListener("click", () => { mReportMonth = x.month; mReportCat = null; document.getElementById("mPage").scrollTop = 0; renderMoneyPage(); });
      card.appendChild(b);
    });
    s.appendChild(card);
    body.appendChild(s);
  }
}

/* v113: monthly spending report — the feed publishes per-month
   aggregates (budget, spent, byCategory) alongside the current
   period's transactions; this renders the current month's category
   split with its under / over / on-budget verdict, then compact
   one-line verdicts for past months.
   v118: each month entry also carries its transactions, so a
   category row taps open to show exactly what he bought in it
   (merchant, bank, date, amount to the cent); past months tap
   open to their category rows with the same drill-down. Feeds
   without per-month transactions render exactly as before. */
let reportOpenCat = null;   // "YYYY-MM|Category" — one category open at a time
let reportOpenMonth = null; // past month key expanded to its categories
function fmtMoneyCents(n) {
  return "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function renderSpendReport() {
  const host = document.getElementById("spendReport");
  if (!host) return;
  host.innerHTML = "";
  const months = (SPEND_DATA && Array.isArray(SPEND_DATA.months)) ? SPEND_DATA.months : [];
  if (!months.length) {
    host.appendChild(el("p", "muted-note", "Your first report builds itself as transactions come in — every charge gets a category, and each month closes with where the money went and whether you came in under, over, or right on budget."));
    return;
  }
  const d0 = new Date();
  const nowKey = d0.getFullYear() + "-" + String(d0.getMonth() + 1).padStart(2, "0");
  const sorted = months.slice().sort((a, b) => String(b.month).localeCompare(String(a.month)));
  const cur = sorted.find((m) => m.month === nowKey) || sorted[0];
  const monthName = (key) => { const d = new Date(key + "-02T12:00:00"); return isNaN(d) ? key : d.toLocaleDateString("en-US", { month: "long", year: "numeric" }); };
  const statusFor = (m) => {
    const spent = Number(m.spent) || 0, budget = Number(m.budget) || 0;
    if (!(budget > 0)) return { txt: fmtMoney(spent) + " spent", cls: "" };
    const diff = budget - spent;
    if (Math.abs(diff) < 0.005) return { txt: "Right on budget · " + fmtMoney(spent) + " of " + fmtMoney(budget), cls: "is-exact" };
    if (diff > 0) return { txt: fmtMoney(diff) + " under budget · " + fmtMoney(spent) + " of " + fmtMoney(budget), cls: "is-under" };
    return { txt: fmtMoney(-diff) + " over budget · " + fmtMoney(spent) + " of " + fmtMoney(budget), cls: "is-over" };
  };
  // Category rows for one month; tappable when the feed carries that
  // month's transactions, expanding to the purchases behind the total.
  const catRows = (m) => {
    const wrap = el("div", "report-cats");
    const cats = Object.entries(m.byCategory || {}).filter(([, v]) => Number(v) > 0).sort((a, b) => Number(b[1]) - Number(a[1]));
    if (!cats.length || !(Number(m.spent) > 0)) {
      wrap.appendChild(el("p", "muted-note", "No spending recorded yet this month."));
      return wrap;
    }
    const txns = Array.isArray(m.transactions) ? m.transactions : null;
    cats.forEach(([name, amtRaw]) => {
      const amt = Number(amtRaw) || 0;
      const catTxns = txns ? txns.filter((t) => t.category === name)
        .sort((a, b) => String(b.date).localeCompare(String(a.date))) : [];
      const tappable = catTxns.length > 0;
      const open = tappable && reportOpenCat === m.month + "|" + name;
      const row = el(tappable ? "button" : "div", "report-cat" + (tappable ? " is-tappable" : "") + (open ? " is-open" : ""));
      if (tappable) {
        row.type = "button";
        row.setAttribute("aria-expanded", open ? "true" : "false");
        row.addEventListener("click", () => {
          reportOpenCat = open ? null : m.month + "|" + name;
          renderSpendReport();
        });
      }
      row.appendChild(el("span", "report-cat-name", name));
      const bar = el("span", "report-cat-bar");
      const fill = el("span", "report-cat-fill");
      fill.style.width = Math.max(2, Math.round(amt / Number(m.spent) * 100)) + "%";
      bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(el("span", "report-cat-amt", fmtMoney(amt) + " · " + Math.round(amt / Number(m.spent) * 100) + "%"));
      if (tappable) row.appendChild(el("span", "report-cat-chev", "›"));
      wrap.appendChild(row);
      if (open) {
        const list = el("ul", "report-cat-txns");
        catTxns.forEach((t) => {
          const li = el("li", "report-txn");
          const left = el("span", "report-txn-main");
          left.appendChild(el("span", "report-txn-merchant", t.merchant || "Transaction"));
          const d = new Date(String(t.date) + "T12:00:00");
          const when = isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
          left.appendChild(el("span", "report-txn-sub", (t.source || "") + (when ? " · " + when : "")));
          li.appendChild(left);
          li.appendChild(el("span", "report-txn-amt", "−" + fmtMoneyCents(t.amount)));
          list.appendChild(li);
        });
        wrap.appendChild(list);
      }
    });
    return wrap;
  };
  host.appendChild(el("div", "report-month", monthName(cur.month)));
  const st = statusFor(cur);
  host.appendChild(el("div", "report-status " + st.cls, st.txt));
  host.appendChild(catRows(cur));
  sorted.filter((m) => m.month !== cur.month).slice(0, 5).forEach((m) => {
    const s = statusFor(m);
    const tappable = Array.isArray(m.transactions) && m.transactions.length > 0;
    const open = tappable && reportOpenMonth === m.month;
    const row = el(tappable ? "button" : "div", "report-past" + (tappable ? " is-tappable" : "") + (open ? " is-open" : ""));
    if (tappable) {
      row.type = "button";
      row.setAttribute("aria-expanded", open ? "true" : "false");
      row.addEventListener("click", () => {
        reportOpenMonth = open ? null : m.month;
        if (!open && reportOpenCat && !reportOpenCat.startsWith(m.month + "|")) reportOpenCat = null;
        renderSpendReport();
      });
    }
    const nameWrap = el("span", "report-past-month", monthName(m.month));
    if (tappable) nameWrap.appendChild(el("span", "report-cat-chev", " ›"));
    row.appendChild(nameWrap);
    row.appendChild(el("span", "report-past-status " + s.cls, s.txt));
    host.appendChild(row);
    if (open) {
      const detail = el("div", "report-past-detail");
      detail.appendChild(catRows(m));
      host.appendChild(detail);
    }
  });
}

/* ---------- NEWS (v58, replaces the Life tab) ----------
   A digest Milo curates twice a day into news.json: importance-
   filtered, deduped, reliable sources only, no hard caps. The app
   just renders it. state.life survives only for tonightPlan. */
let NEWS = null;
async function loadNews() {
  try {
    const res = await fetch("news.json", { cache: "no-store" });
    if (res.ok) { NEWS = await res.json(); renderNews(); loadLiveNews(); }
  } catch (e) { /* offline — keep whatever is on screen */ }
}

/* ---------- LIVE NEWS (v101, hybrid) ----------
   Top Stories stay Milo-curated (news.json). The five sections
   additionally poll GDELT — a free, keyless, CORS-open news index —
   straight from the phone: per-section queries restricted to
   reliable outlets, deduped against the curated edition, rumor /
   opinion headlines dropped, each story tagged with one of Sean's
   topics. GDELT allows ~1 request / 5s, so section fetches are
   staggered and results cached ~20 min in localStorage. Any
   section whose fetch fails simply keeps its curated stories. */
let LIVE_NEWS = null; // { fetchedAt, sections: { title: [story] } }
let liveLoading = false;
let liveCacheLoaded = false;
let LIVE_STAGGER_MS = 5500;
const LIVE_TTL_MS = 20 * 60 * 1000;
const LIVE_JUNK_RE = /rumou?r|power rankings|mock draft|best bets|betting odds|opinion:/i;
const LIVE_SOURCE_LABELS = {
  "espn.com": "ESPN", "theathletic.com": "The Athletic", "bbc.com": "BBC", "bbc.co.uk": "BBC",
  "latimes.com": "LA Times", "reuters.com": "Reuters", "apnews.com": "AP", "nytimes.com": "NY Times",
  "theverge.com": "The Verge", "techcrunch.com": "TechCrunch", "wired.com": "Wired",
  "skysports.com": "Sky Sports", "cbssports.com": "CBS Sports", "marca.com": "Marca",
  "laist.com": "LAist", "ktla.com": "KTLA", "abc7.com": "ABC7", "variety.com": "Variety",
  "hollywoodreporter.com": "Hollywood Reporter", "rollingstone.com": "Rolling Stone",
  "pitchfork.com": "Pitchfork", "theguardian.com": "The Guardian", "cnbc.com": "CNBC",
  "bloomberg.com": "Bloomberg", "wsj.com": "WSJ", "npr.org": "NPR", "ign.com": "IGN",
  "arstechnica.com": "Ars Technica", "macrumors.com": "MacRumors", "eater.com": "Eater",
};
const LIVE_SECTIONS = [
  {
    title: "Sports",
    query: "(Lakers OR Arsenal OR \"Real Madrid\" OR Barcelona OR \"Premier League\" OR \"Champions League\" OR Dodgers OR NBA OR soccer)",
    sources: ["espn.com", "theathletic.com", "bbc.com", "bbc.co.uk", "skysports.com", "cbssports.com", "nba.com", "mlb.com", "foxsports.com", "si.com", "latimes.com", "marca.com", "uefa.com", "premierleague.com", "nytimes.com", "reuters.com", "apnews.com", "theguardian.com"],
    topics: [
      ["Los Angeles Lakers", ["lakers", "lebron", "doncic", "austin reaves"]],
      ["Arsenal", ["arsenal", "arteta", "saka"]],
      ["Real Madrid", ["real madrid", "mbappe", "mbappé", "vinicius", "bellingham"]],
      ["FC Barcelona", ["barcelona", "barca", "barça", "lamine yamal"]],
      ["Premier League", ["premier league", "manchester united", "man city", "manchester city", "liverpool", "chelsea", "tottenham"]],
      ["UEFA Champions League", ["champions league", "ucl"]],
      ["Los Angeles Dodgers", ["dodgers", "ohtani"]],
      ["Fitness & training science", ["vo2", "marathon", "strength training", "zone 2", "exercise study", "training study"]],
      ["World soccer & transfers", ["transfer", "signs for", "world cup", "signing"]],
    ],
    defaultTopic: "",
  },
  {
    title: "Local",
    query: "(\"Los Angeles\" OR \"Santa Monica\" OR \"Culver City\" OR California)",
    sources: ["latimes.com", "laist.com", "ktla.com", "abc7.com", "nbclosangeles.com", "eater.com", "smdp.com", "dailynews.com", "patch.com", "spectrumnews1.com", "foxla.com", "laweekly.com", "timeout.com"],
    topics: [
      ["Santa Monica news", ["santa monica"]],
      ["Culver City news", ["culver city"]],
      ["LA food & restaurants", ["restaurant", "chef", "dining", "taqueria", "bakery", "coffee shop", "food hall"]],
      ["LA events", ["festival", "things to do", "exhibition", "concert", "street fair"]],
      ["California news", ["california", "sacramento", "newsom", "statewide"]],
      ["Los Angeles news", ["los angeles", "la county", "lapd", "metro line"]],
    ],
    defaultTopic: "Los Angeles news",
  },
  {
    title: "World & Money",
    query: "(economy OR \"stock market\" OR \"Federal Reserve\" OR inflation OR Congress OR \"White House\" OR tariffs OR election)",
    sources: ["reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "nytimes.com", "wsj.com", "bloomberg.com", "cnbc.com", "ft.com", "washingtonpost.com", "marketwatch.com", "barrons.com", "politico.com", "thehill.com", "npr.org", "theguardian.com", "economist.com", "kiplinger.com", "nerdwallet.com", "forbes.com"],
    topics: [
      ["Stock market & investing", ["stock", "stocks", "s&p", "nasdaq", "dow ", "shares", "wall street", "earnings", "investors"]],
      ["Personal finance", ["mortgage", "retirement", "401k", "savings account", "credit card debt", "social security", "tax refund"]],
      ["US politics", ["trump", "congress", "senate", "white house", "election", "supreme court", "republican", "democrat"]],
      ["Business & economy", ["economy", "inflation", "federal reserve", "jobs report", "unemployment", "gdp", "tariffs", "recession"]],
      ["World news", ["ukraine", "gaza", "europe", "china", "russia", "nato", "united nations", "israel", "iran"]],
    ],
    defaultTopic: "US national news",
  },
  {
    title: "Tech & Work",
    query: "(Apple OR iPhone OR \"artificial intelligence\" OR OpenAI OR Nintendo OR programming OR gadgets OR \"video games\")",
    sources: ["theverge.com", "techcrunch.com", "wired.com", "arstechnica.com", "engadget.com", "macrumors.com", "9to5mac.com", "ign.com", "gamespot.com", "eurogamer.net", "nintendolife.com", "bloomberg.com", "reuters.com", "nytimes.com", "zdnet.com", "theguardian.com", "bbc.com", "bbc.co.uk"],
    topics: [
      ["AI news", ["artificial intelligence", "openai", "chatgpt", "anthropic", "ai model", "machine learning", "gemini", "copilot", " ai "]],
      ["Apple & iPhone", ["apple", "iphone", "ipad", "macbook", "ios "] ],
      ["Video games & Nintendo", ["nintendo", "switch 2", "playstation", "xbox", "video game", "zelda", "mario"]],
      ["Web dev & programming", ["javascript", "programming", "developer", "open source", "github", "coding"]],
      ["Gadgets & apps", ["gadget", "headphones", "smartwatch", "android", "pixel", "samsung", "app store"]],
    ],
    defaultTopic: "Tech industry",
  },
  {
    title: "Culture",
    query: "(movies OR \"new album\" OR Netflix OR novel OR nutrition OR menswear OR \"TV series\")",
    sources: ["variety.com", "hollywoodreporter.com", "rollingstone.com", "pitchfork.com", "vulture.com", "avclub.com", "nytimes.com", "latimes.com", "ign.com", "menshealth.com", "gq.com", "esquire.com", "theguardian.com", "npr.org", "healthline.com"],
    topics: [
      ["Movies & TV", ["movie", "film", "netflix", "hbo", "box office", "trailer", "streaming", "tv series", "season finale"]],
      ["Music", ["album", "tour dates", "new single", "billboard", "concert tour"]],
      ["Books & reading", ["novel", "author", "memoir", "bestseller", "book review"]],
      ["Health & nutrition science", ["nutrition", "diet", "protein", "vitamin", "gut health", "sleep study"]],
      ["Men's style & gear", ["menswear", "grooming", "sneakers", "fashion week"]],
    ],
    defaultTopic: "",
  },
];
function liveDomainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return ""; }
}
function liveTitleKey(t) {
  return String(t || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).slice(0, 7).join(" ");
}
function liveTopicFor(cfg, title) {
  const t = " " + String(title || "").toLowerCase() + " ";
  for (const [topic, keys] of cfg.topics) {
    if (keys.some((k) => t.includes(k))) return topic;
  }
  return cfg.defaultTopic;
}
function gdeltIso(seen) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(seen || ""));
  if (m) return m[1] + "-" + m[2] + "-" + m[3] + "T" + m[4] + ":" + m[5] + ":" + m[6] + "Z";
  return seen || "";
}
function liveWordSet(t) {
  return new Set(String(t || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 1));
}
function cleanLiveArticles(cfg, articles) {
  const seenUrl = new Set();
  const seenTitles = []; // word sets — near-dup headlines count as dupes
  const isDupTitle = (title) => {
    const ws = liveWordSet(title);
    if (ws.size < 4) return false;
    return seenTitles.some((seen) => {
      let inter = 0;
      ws.forEach((w) => { if (seen.has(w)) inter++; });
      return inter / (ws.size + seen.size - inter) >= 0.55;
    });
  };
  if (NEWS) {
    (NEWS.top || []).forEach((s) => { seenUrl.add(s.url); seenTitles.push(liveWordSet(s.title)); });
    (NEWS.sections || []).forEach((sec) => (sec.stories || []).forEach((s) => seenUrl.add(s.url)));
  }
  const out = [];
  (articles || []).forEach((a) => {
    if (!a || !a.url || !a.title) return;
    if (a.language && a.language !== "English") return;
    const dom = liveDomainOf(a.url);
    if (!cfg.sources.some((d) => dom === d || dom.endsWith("." + d))) return;
    const title = String(a.title).trim();
    if (title.length < 24 || LIVE_JUNK_RE.test(title)) return;
    if (seenUrl.has(a.url) || isDupTitle(title)) return;
    seenUrl.add(a.url); seenTitles.push(liveWordSet(title));
    out.push({
      topic: liveTopicFor(cfg, title), title,
      source: LIVE_SOURCE_LABELS[dom] || dom, url: a.url,
      publishedAt: gdeltIso(a.seendate), blurb: "",
    });
  });
  return out.slice(0, 40); // v125: more stories per section
}
async function fetchLiveSection(cfg, span) {
  const url = "https://api.gdeltproject.org/api/v2/doc/doc?query=" +
    encodeURIComponent(cfg.query + " sourcelang:english") +
    "&mode=ArtList&maxrecords=150&format=json&timespan=" + (span || "24h") + "&sort=DateDesc";
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
  try {
    const res = await fetch(url, ctrl ? { signal: ctrl.signal } : {});
    if (!res.ok) return null;
    const data = await res.json();
    return cleanLiveArticles(cfg, data && data.articles);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function loadLiveCache() {
  if (liveCacheLoaded) return;
  liveCacheLoaded = true;
  try {
    const raw = localStorage.getItem("todayHub.liveNews.v1");
    if (raw) { const p = JSON.parse(raw); if (p && p.sections) LIVE_NEWS = p; }
  } catch (e) { /* no cache yet */ }
}
function saveLiveCache() {
  try { localStorage.setItem("todayHub.liveNews.v1", JSON.stringify(LIVE_NEWS)); } catch (e) { /* storage full — live still renders */ }
}
async function loadLiveNews() {
  loadLiveCache();
  if (liveLoading) return;
  if (LIVE_NEWS && Date.now() - (LIVE_NEWS.fetchedAt || 0) < LIVE_TTL_MS) return;
  liveLoading = true;
  renderNews();
  for (let i = 0; i < LIVE_SECTIONS.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, LIVE_STAGGER_MS));
    try {
      const stories = await fetchLiveSection(LIVE_SECTIONS[i]);
      if (stories && stories.length) {
        LIVE_NEWS = LIVE_NEWS || { fetchedAt: 0, sections: {} };
        LIVE_NEWS.sections[LIVE_SECTIONS[i].title] = stories;
        LIVE_NEWS.fetchedAt = Date.now();
        saveLiveCache();
        renderNews();
      }
    } catch (e) { /* this section keeps its curated stories */ }
  }
  liveLoading = false;
  renderNews();
}
function liveStoriesAll() {
  loadLiveCache();
  const out = [];
  if (LIVE_NEWS && LIVE_NEWS.sections) {
    Object.keys(LIVE_NEWS.sections).forEach((k) => (LIVE_NEWS.sections[k] || []).forEach((s) => out.push(s)));
  }
  return out;
}
function storyTime(iso) {
  if (!iso) return "";
  // v60: date-only values ("2026-12-03") parse as UTC midnight, which
  // made today's stories read "Yesterday" in California. Treat a bare
  // date as that LOCAL calendar day, and bucket by local days, not 24h.
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const d = new Date(dateOnly ? iso + "T12:00:00" : iso);
  if (isNaN(d)) return "";
  const now = new Date();
  const dayMs = 86400000;
  const dayDiff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) -
    new Date(d.getFullYear(), d.getMonth(), d.getDate())) / dayMs);
  if (dayDiff <= 0) {
    if (dateOnly) return "Today";
    const mins = Math.max(1, Math.round((now - d) / 60000));
    if (mins < 60) return mins + "m ago";
    return Math.round(mins / 60) + "h ago";
  }
  if (dayDiff === 1) return "Yesterday";
  if (dayDiff < 7) return dayDiff + "d ago";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
/* v125: News is one mixed feed. Section chips filter it (All,
   Sports, World, Money, Tech, Local, Culture, Saved); the top story
   leads All as a quiet white card; the list keeps loading as you
   scroll (curated edition + live GDELT, and a 48-hour live pull when
   the first batch runs out). Listen reads the filtered list aloud
   with the phone's built-in voice. */
const N2_SECTIONS = ["Sports", "World", "Money", "Tech", "Local", "Culture"];
const N2_COL = { Sports: "#a3470f", World: "#2a3aa8", Money: "#1d6b43", Tech: "#6d3fc0", Local: "#0e6b80", Culture: "#9d174d" };
let newsSection = "All";
let newsShown = 20;
let newsMoreLoading = false, newsMoreDone = false;
function n2SectionOf(s, curatedSection) {
  const t = (" " + (s.topic || "") + " ").toLowerCase();
  if (/stock|invest|finance|econom|business|market/.test(t)) return "Money";
  if (/lakers|arsenal|dodgers|madrid|barcelona|premier|champions|soccer|sport|nba|transfer|fitness/.test(t)) return "Sports";
  if (/ ai |ai news|tech|apple|iphone|nintendo|game|programming|gadget|web dev/.test(t)) return "Tech";
  if (/los angeles|santa monica|culver|california|la events|la food/.test(t)) return "Local";
  if (/movie|music|book|health|nutrition|style|culture|tv/.test(t)) return "Culture";
  if (curatedSection === "Sports" || curatedSection === "Local" || curatedSection === "Culture") return curatedSection;
  if (curatedSection === "Tech & Work") return "Tech";
  return "World";
}
function n2Time(s) {
  const iso = s.publishedAt || "";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso + "T09:00:00" : iso);
  return isNaN(d) ? 0 : d.getTime();
}
function newsPool() {
  if (!NEWS) return [];
  loadLiveCache();
  const out = [], seenUrl = new Set(), seenTitle = new Set();
  const add = (s, sec) => {
    if (!s || !s.url || !s.title) return;
    const tk = liveTitleKey(s.title);
    if (seenUrl.has(s.url) || seenTitle.has(tk)) return;
    seenUrl.add(s.url); seenTitle.add(tk);
    out.push(Object.assign({}, s, { section: n2SectionOf(s, sec) }));
  };
  const tops = NEWS.top || [];
  if (tops[0]) { seenUrl.add(tops[0].url); seenTitle.add(liveTitleKey(tops[0].title)); }
  tops.slice(1).forEach((s) => add(s, ""));
  (NEWS.sections || []).forEach((sec) => (sec.stories || []).forEach((s) => add(s, sec.title)));
  if (LIVE_NEWS && LIVE_NEWS.sections) Object.keys(LIVE_NEWS.sections).forEach((k) => (LIVE_NEWS.sections[k] || []).forEach((s) => add(s, k)));
  (LIVE_NEWS && LIVE_NEWS.more ? LIVE_NEWS.more : []).forEach((s) => add(s, s.liveSection || ""));
  return out.sort((a, b) => n2Time(b) - n2Time(a));
}
function newsFiltered() {
  if (newsSection === "Saved") return (state.savedNews || []).slice().reverse();
  const pool = newsPool();
  return newsSection === "All" ? pool : pool.filter((s) => s.section === newsSection);
}
function n2IsSaved(s) { return (state.savedNews || []).some((x) => x.url === s.url); }
function n2ToggleSave(s) {
  state.savedNews = state.savedNews || [];
  if (n2IsSaved(s)) state.savedNews = state.savedNews.filter((x) => x.url !== s.url);
  else state.savedNews.push({ url: s.url, title: s.title, source: s.source, topic: s.topic, section: s.section || n2SectionOf(s, ""), blurb: s.blurb || "", publishedAt: s.publishedAt || "" });
  save();
}
function n2Ago(s) {
  const t = n2Time(s);
  if (!t) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s.publishedAt || "")) return storyTime(s.publishedAt);
  const mins = Math.max(1, Math.round((Date.now() - t) / 60000));
  if (mins < 60) return mins + "m";
  if (mins < 24 * 60) return Math.round(mins / 60) + "h";
  return storyTime(s.publishedAt);
}
const N2_BOOKMARK = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 4h12v17l-6-4-6 4z"/></svg>';
function n2Row(s, i) {
  const row = el("div", "n2-row");
  const a = el("a", "n2-link");
  a.href = s.url; a.target = "_blank"; a.rel = "noopener";
  const tag = el("span", "n2-tag", (s.topic || s.section || "").toUpperCase());
  tag.style.color = N2_COL[s.section] || "#3a4152";
  a.appendChild(tag);
  a.appendChild(el("span", "n2-title", s.title));
  if (s.blurb && i % 3 === 0) a.appendChild(el("span", "n2-blurb", s.blurb));
  row.appendChild(a);
  const meta = el("div", "n2-meta");
  meta.appendChild(el("span", "", [s.source, n2Ago(s)].filter(Boolean).join(" · ")));
  const sv = el("button", "n2-save" + (n2IsSaved(s) ? " is-on" : ""));
  sv.type = "button";
  sv.setAttribute("aria-label", (n2IsSaved(s) ? "Unsave " : "Save ") + s.title);
  sv.setAttribute("aria-pressed", String(n2IsSaved(s)));
  sv.innerHTML = N2_BOOKMARK;
  sv.addEventListener("click", () => { n2ToggleSave(s); renderNews(); });
  meta.appendChild(sv);
  row.appendChild(meta);
  return row;
}
function renderNews() {
  const chipsHost = document.getElementById("newsChips");
  const feed = document.getElementById("newsFeed");
  const topHost = document.getElementById("newsTop");
  if (!chipsHost || !feed) return;
  // chips
  chipsHost.innerHTML = "";
  ["All"].concat(N2_SECTIONS, ["Saved"]).forEach((name) => {
    const b = el("button", "n2-chip" + (newsSection === name ? " is-on" : ""));
    b.type = "button";
    b.setAttribute("aria-pressed", String(newsSection === name));
    if (N2_COL[name] && newsSection !== name) { const d = el("i"); d.style.background = N2_COL[name]; b.appendChild(d); }
    b.appendChild(document.createTextNode(name));
    b.addEventListener("click", () => { newsSection = name; newsShown = 20; newsMoreDone = false; renderNews(); window.scrollTo({ top: 0 }); });
    chipsHost.appendChild(b);
  });
  topHost.innerHTML = ""; feed.innerHTML = "";
  const upd = document.getElementById("newsUpdated");
  if (!NEWS) { upd.textContent = "News"; feed.appendChild(el("div", "c2-empty", "Your first digest is on its way.")); return; }
  const list = newsFiltered();
  const total = list.length + (newsSection === "All" && NEWS.top && NEWS.top[0] ? 1 : 0);
  upd.textContent = newsSection === "All"
    ? (NEWS.edition || "Today") + " · " + total + " stories"
    : newsSection + " · " + list.length + (list.length === 1 ? " story" : " stories");
  const ll = document.getElementById("newsListenLabel");
  if (ll && !n2Playing) {
    const words = list.slice(0, 20).reduce((a, s) => a + (s.title + " " + (s.blurb || "")).split(/\s+/).length, 0) + (newsSection === "All" && NEWS.top && NEWS.top[0] ? 60 : 0);
    ll.textContent = "Listen · " + Math.max(1, Math.round(words / 160)) + " min";
  }
  // top story (All only)
  const t0 = NEWS.top && NEWS.top[0];
  if (newsSection === "All" && t0) {
    const a = el("a", "n2-top");
    a.href = t0.url; a.target = "_blank"; a.rel = "noopener";
    const lab = el("div", "n2-top-label");
    lab.appendChild(el("b", "", "TOP STORY"));
    lab.appendChild(el("span", "", "· " + (t0.topic || "").toUpperCase()));
    a.appendChild(lab);
    a.appendChild(el("div", "n2-top-title", t0.title));
    if (t0.blurb) a.appendChild(el("div", "n2-top-blurb", t0.blurb));
    a.appendChild(el("div", "n2-top-meta", [t0.source, n2Ago(t0)].filter(Boolean).join(" · ")));
    topHost.appendChild(a);
  }
  if (!list.length) {
    feed.appendChild(el("div", "c2-empty", newsSection === "Saved" ? "Tap the bookmark on any story to save it here." : (liveLoading ? "Loading " + newsSection.toLowerCase() + " stories…" : "Nothing in " + newsSection + " right now.")));
  }
  list.slice(0, newsShown).forEach((s, i) => feed.appendChild(n2Row(s, i)));
  if (newsSection !== "Saved" && list.length) {
    const tail = el("div", "n2-tail");
    if (newsShown < list.length || newsMoreLoading || liveLoading) { tail.appendChild(el("span", "n2-spin")); tail.appendChild(document.createTextNode("Loading more stories")); }
    else tail.textContent = "You're all caught up";
    feed.appendChild(tail);
  }
}
/* keep loading as the end of the list comes into view */
function n2LoadMore() {
  const list = newsFiltered();
  if (newsShown < list.length) { newsShown += 20; renderNews(); return; }
  if (newsSection === "Saved" || newsMoreLoading || newsMoreDone || liveLoading) return;
  newsMoreLoading = true; renderNews();
  loadLiveMore().finally(() => { newsMoreLoading = false; newsMoreDone = true; newsShown += 20; renderNews(); });
}
/* a deeper, 48-hour live pull for the section in view (or all) */
async function loadLiveMore() {
  const cfgs = newsSection === "All" ? LIVE_SECTIONS : LIVE_SECTIONS.filter((c) => {
    if (newsSection === "World" || newsSection === "Money") return c.title === "World & Money";
    if (newsSection === "Tech") return c.title === "Tech & Work";
    return c.title === newsSection;
  });
  LIVE_NEWS = LIVE_NEWS || { fetchedAt: 0, sections: {} };
  LIVE_NEWS.more = LIVE_NEWS.more || [];
  for (let i = 0; i < cfgs.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, LIVE_STAGGER_MS));
    try {
      const stories = await fetchLiveSection(cfgs[i], "48h");
      (stories || []).forEach((s) => { s.liveSection = cfgs[i].title; LIVE_NEWS.more.push(s); });
      LIVE_NEWS.more = LIVE_NEWS.more.slice(-300);
      saveLiveCache(); renderNews();
    } catch (e) { /* keep what we have */ }
  }
}
(function wireNewsScroll() {
  const sentinel = document.getElementById("newsSentinel");
  if (!sentinel || typeof IntersectionObserver === "undefined") return;
  new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting) && !document.getElementById("page-news").hidden) n2LoadMore();
  }, { rootMargin: "600px 0px" }).observe(sentinel);
})();

/* Listen — the phone's built-in voice reads the filtered list */
let n2Queue = [], n2Index = 0, n2Playing = false, n2Paused = false;
const N2_PLAY = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5l12 7-12 7z"/></svg>';
const N2_PAUSE = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';
function n2Speak() {
  const synth = window.speechSynthesis;
  if (!synth) return;
  synth.cancel();
  if (n2Index >= n2Queue.length) { n2StopListening(); return; }
  const s = n2Queue[n2Index];
  const text = (s.topic ? s.topic + ". " : "") + s.title + ". " + (s.blurb || "");
  const u = new SpeechSynthesisUtterance(text.replace(/\s+/g, " "));
  u.rate = 1.02; u.lang = "en-US";
  u.onend = () => { if (n2Playing && !n2Paused) { n2Index++; n2Speak(); } };
  synth.speak(u);
  n2PaintPlayer();
}
function n2PaintPlayer() {
  const p = document.getElementById("newsPlayer");
  if (!p) return;
  p.hidden = !n2Playing;
  if (!n2Playing) return;
  const s = n2Queue[n2Index] || {};
  document.getElementById("newsPlayerSub").textContent = "Listening · " + (n2Queue.label || "News") + " · " + (n2Index + 1) + " of " + n2Queue.length;
  document.getElementById("newsPlayerTitle").textContent = s.title || "";
  document.getElementById("newsPlayerBar").style.width = ((n2Index + 1) / Math.max(1, n2Queue.length) * 100) + "%";
  const pp = document.getElementById("newsPlayPause");
  pp.innerHTML = n2Paused ? N2_PLAY : N2_PAUSE;
  pp.setAttribute("aria-label", n2Paused ? "Resume" : "Pause");
}
function n2StartListening() {
  if (!window.speechSynthesis) { alert("Listening isn't supported in this browser."); return; }
  const list = newsFiltered().slice(0, 20);
  const t0 = NEWS && NEWS.top && NEWS.top[0];
  n2Queue = (newsSection === "All" && t0 ? [t0] : []).concat(list);
  n2Queue.label = newsSection === "All" ? "Top stories" : newsSection;
  if (!n2Queue.length) return;
  n2Index = 0; n2Playing = true; n2Paused = false;
  n2Speak();
}
function n2StopListening() {
  n2Playing = false; n2Paused = false;
  try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
  n2PaintPlayer(); renderNews();
}
(function wireListen() {
  const b = document.getElementById("newsListen");
  if (!b) return;
  b.addEventListener("click", () => { if (n2Playing) n2StopListening(); else n2StartListening(); });
  document.getElementById("newsPlayPause").addEventListener("click", () => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    if (n2Paused) { n2Paused = false; n2Speak(); } else { n2Paused = true; synth.cancel(); }
    n2PaintPlayer();
  });
  document.getElementById("newsNext").addEventListener("click", () => { n2Paused = false; n2Index++; n2Speak(); });
  document.getElementById("newsStop").addEventListener("click", n2StopListening);
})();

function renderAll() { renderToday(); renderWeek(); renderCoaching(); renderHealth(); renderMoney(); renderNews(); }

/* ---------- tabs ---------- */
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
    document.querySelectorAll(".tab-page").forEach((p) => { p.hidden = p.id !== "page-" + btn.dataset.tab; });
    window.scrollTo(0, 0);
    if (btn.dataset.tab === "today") refreshLiveGames(false); // throttled inside
    if (btn.dataset.tab === "news") loadNews();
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
  // v68: collapse the composer back to the minimal + Add pill.
  const p = document.getElementById("tlAddPanel");
  const b = document.getElementById("tlAddBtn");
  if (p) p.hidden = true;
  if (b) { b.setAttribute("aria-expanded", "false"); b.classList.remove("is-open"); }
});

/* v68: minimal + Add pill in the Hour by Hour header opens the
   inline composer; tapping again closes it. */
document.getElementById("tlAddBtn").addEventListener("click", () => {
  const p = document.getElementById("tlAddPanel");
  const b = document.getElementById("tlAddBtn");
  p.hidden = !p.hidden;
  b.setAttribute("aria-expanded", String(!p.hidden));
  b.classList.toggle("is-open", !p.hidden);
  /* v76: no auto-focus — focusing the time input made iOS pop the time
     picker open the moment the panel appeared. Sean just wants the fields. */
});

/* v82: Week events composer — Sean adds his own deadlines/events
   in-app (stored on the phone, no GitHub round-trip). Time is free
   text on purpose: his events use "10:30am" and "Evening" alike. */
document.getElementById("evAddBtn").addEventListener("click", () => {
  const p = document.getElementById("evAddPanel");
  const b = document.getElementById("evAddBtn");
  p.hidden = !p.hidden;
  b.setAttribute("aria-expanded", String(!p.hidden));
  b.classList.toggle("is-open", !p.hidden);
  if (!p.hidden) {
    const d = document.getElementById("evDate");
    if (d && !d.value) d.value = todayKey();
  }
});
document.getElementById("eventAddForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const title = document.getElementById("evTitle").value.trim();
  const date = document.getElementById("evDate").value;
  if (!title || !date) return;
  state.events.push({
    id: uid(), date, title,
    time: document.getElementById("evTime").value.trim(),
    place: document.getElementById("evPlace").value.trim(),
  });
  e.target.reset();
  save(); renderWeek(); renderCoaching();
  const p = document.getElementById("evAddPanel");
  const b = document.getElementById("evAddBtn");
  if (p) p.hidden = true;
  if (b) { b.setAttribute("aria-expanded", "false"); b.classList.remove("is-open"); }
});

document.getElementById("themeSelect").addEventListener("change", (e) => { state.coaching.theme = e.target.value; save(); activeDeckId = null; dxAnimate = true; renderDrills(); });
document.getElementById("dxSearch").addEventListener("input", (e) => { drillQuery = e.target.value; dxAnimate = true; renderDrillList(); });
/* v122: add-a-drill sheet — name, 15/20/25/30/Custom minutes,
   optional coaching points (one per line), or pick from the library. */
let sessCustomOn = false;
function drillSheetMins() {
  if (sessCustomOn) return Math.max(0, Math.min(180, parseInt(document.getElementById("sessCustom").value, 10) || 0));
  return sessMins;
}
function syncDrillSheet() {
  document.querySelectorAll("#sessDurs .sess-dur").forEach((x) => {
    const on = x.dataset.mins === "custom" ? sessCustomOn : (!sessCustomOn && parseInt(x.dataset.mins, 10) === sessMins);
    x.setAttribute("aria-pressed", String(on));
  });
  document.getElementById("sessCustomRow").hidden = !sessCustomOn;
  const mins = drillSheetMins();
  const total = (state.coaching.blocks || []).reduce((t, b) => t + (b.mins || 0), 0);
  const start = 17 * 60 + 30 + total;
  const when = document.getElementById("sessWhen");
  if (mins) {
    const after = total + mins;
    when.textContent = c2Range(start, start + mins) + " · " + (after > 90 ? (after - 90) + " min over" : after === 90 ? "fills 90 min" : (90 - after) + " min left");
    when.classList.toggle("is-over", after > 90);
  } else { when.textContent = ""; }
  document.getElementById("drillAddSave").disabled = !document.getElementById("sessName").value.trim() || !mins;
}
function openDrillSheet() {
  document.getElementById("sessForm").reset();
  sessMins = 15; sessCustomOn = false;
  syncDrillSheet();
  calOpenSheet("drillAddSheet");
  setTimeout(() => { try { document.getElementById("sessName").focus({ preventScroll: true }); } catch (e) {} }, 220);
}
document.querySelectorAll("#sessDurs .sess-dur").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.mins === "custom") {
      sessCustomOn = true; syncDrillSheet();
      setTimeout(() => { try { document.getElementById("sessCustom").focus(); } catch (e) {} }, 30);
      return;
    }
    sessCustomOn = false;
    sessMins = parseInt(btn.dataset.mins, 10) || 15;
    syncDrillSheet();
  });
});
["sessName", "sessCustom"].forEach((id) => document.getElementById(id).addEventListener("input", syncDrillSheet));
document.getElementById("sessAddOpen").addEventListener("click", openDrillSheet);
document.getElementById("drillAddCancel").addEventListener("click", () => calCloseSheet("drillAddSheet"));
document.getElementById("drillAddSheet").addEventListener("click", (e) => { if (e.target.id === "drillAddSheet") calCloseSheet("drillAddSheet"); });
document.getElementById("drillPick").addEventListener("click", () => {
  calCloseSheet("drillAddSheet");
  const lib = document.getElementById("drillLibrary");
  if (lib) setTimeout(() => lib.scrollIntoView({ behavior: "smooth", block: "start" }), 200);
});
document.getElementById("coachEvAdd").addEventListener("click", () => openCalAdd(todayKey(), false, "coach"));
document.getElementById("sessFinish").addEventListener("click", finishSession);
document.getElementById("sessTitle").addEventListener("click", openDateEditor);
document.getElementById("sessForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = document.getElementById("sessName").value.trim();
  const mins = drillSheetMins();
  if (!name || !mins) return;
  state.coaching.blocks = state.coaching.blocks || [];
  state.coaching.blocks.push({ id: uid(), mins, name, details: document.getElementById("sessDetails").value.trim() });
  save(); renderCoaching();
  calCloseSheet("drillAddSheet");
});
document.getElementById("workoutNote").addEventListener("input", (e) => { state.workoutNote = e.target.value; save(); });
/* v68: the Tonight card is gone (Sean's request). The plan itself
   still lives on the 8pm "Tonight" row in Hour by Hour — tapping that
   row opens this editor, and the command-center Connection system
   still reads it. */

/* v124: the old payday / allocation inputs are gone — paychecks are logged in the Add paycheck sheet. */
/* v103: the manual spending controls (chips, custom form, undo,
   reset, budget editor) are gone — the card is feed-driven now. */
document.getElementById("gamesRefresh").addEventListener("click", () => refreshLiveGames(true));

// v94: pull-to-refresh replaces the header refresh button. The
// refresh action is unchanged: check for a new app version,
// refresh the live games, then reload so the newest shell shows.
// If a new service worker takes over, the controllerchange handler
// in index.html reloads first and this timer becomes a no-op.
let ptrRefreshing = false;
async function doAppRefresh() {
  if (ptrRefreshing) return;
  ptrRefreshing = true;
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    }
  } catch (err) { /* offline etc. — reload anyway */ }
  refreshLiveGames(true);
  setTimeout(() => {
    if (window.__thReloading) return;
    window.__thReloading = true;
    window.location.reload();
  }, 600);
}

/* Pull-to-refresh: a downward drag starting at the very top of
   the page pulls in the indicator; release past the threshold to
   refresh. Only single-finger, vertical-dominant gestures engage,
   and never while an edit sheet is open. */
(function wirePullToRefresh() {
  const ind = document.getElementById("ptrIndicator");
  if (!ind) return;
  const glyph = ind.querySelector(".ptr-glyph");
  const HIDDEN = -64, MAX = 84, ARM = 62;
  let startX = 0, startY = 0, offset = 0, tracking = false, engaged = false;
  const sheetOpen = () => ["blockSheet", "eventSheet", "planSheet", "dateSheet", "editSheet", "setSheet", "runSheet", "infoSheet"]
    .some((id) => { const s = document.getElementById(id); return s && !s.hidden; });
  function setInd(o, animate) {
    ind.style.transition = animate ? "transform .25s ease" : "none";
    ind.style.transform = "translate(-50%, " + (HIDDEN + o) + "px)";
    if (glyph) glyph.style.transform = "rotate(" + (o / MAX) * 300 + "deg)";
  }
  document.addEventListener("touchstart", (e) => {
    if (ptrRefreshing || e.touches.length !== 1 || sheetOpen()) { tracking = false; return; }
    if ((window.scrollY || 0) > 0) { tracking = false; return; }
    tracking = true; engaged = false; offset = 0;
    startX = e.touches[0].clientX; startY = e.touches[0].clientY;
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!tracking) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (!engaged) {
      if (dy > 10 && dy > Math.abs(dx) * 1.4 && (window.scrollY || 0) <= 0) engaged = true;
      else if (Math.abs(dx) > 10 || dy < -10) { tracking = false; return; }
      else return;
    }
    if (e.cancelable) e.preventDefault();
    offset = Math.min(MAX, dy * 0.55);
    setInd(offset, false);
  }, { passive: false });
  function endGesture() {
    if (!tracking) return;
    tracking = false;
    if (engaged && offset >= ARM) {
      ind.style.transition = "transform .2s ease";
      ind.style.transform = "translate(-50%, " + (HIDDEN + 54) + "px)";
      if (glyph) glyph.classList.add("ptr-spin");
      doAppRefresh();
    } else if (engaged) {
      setInd(0, true);
    }
    engaged = false; offset = 0;
  }
  document.addEventListener("touchend", endGesture);
  document.addEventListener("touchcancel", endGesture);
})();

// Keep the now/next/progress state fresh: re-render the Today tab
// every minute. Guarded so the interval never stacks, and a tick is
// skipped while Sean is typing in a Today-tab form (don't steal focus).
let todayTick = null;
function refreshTodayIfIdle() {
  if (document.hidden) return;
  const page = document.getElementById("page-today");
  if (!page || page.hidden) return;
  const active = document.activeElement;
  const typing = active && page.contains(active)
    && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT")
    && active.type !== "checkbox";
  if (typing) return;
  renderToday();
}
function startTodayClock() {
  if (todayTick) return;
  todayTick = setInterval(refreshTodayIfIdle, 60 * 1000);
  // v119: when the app comes back from the background (iOS pauses timers),
  // repaint right away so the now/next line and the date aren't stale.
  document.addEventListener("visibilitychange", refreshTodayIfIdle);
}


/* v8/v9 Today space-savers: smooth jump + meal flash + collapsible reminders */
function scrollToId(id) {
  const n = document.getElementById(id);
  if (n) n.scrollIntoView({ behavior: "smooth", block: "start" });
}
function flashTimelineType(type) {
  setTimeout(() => {
    document.querySelectorAll(".tl-item.type-" + type).forEach((n) => {
      n.classList.add("tl-flash");
      setTimeout(() => n.classList.remove("tl-flash"), 1600);
    });
  }, 350);
}
let remindersOpen = false;
function setRemindersOpen(open) {
  remindersOpen = open;
  const card = document.getElementById("remindersCard");
  const body = document.getElementById("remindersBody");
  const btn = document.getElementById("remindersToggle");
  if (!card || !body || !btn) return;
  body.hidden = !open;
  card.classList.toggle("is-collapsed", !open);
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}
document.getElementById("remindersToggle").addEventListener("click", () => setRemindersOpen(!remindersOpen));

/* v120: Today quick actions. Reminder shows/hides the reminders card
   (it no longer sits on Today full-time), Add to day opens the
   hour-by-hour composer, Log meal jumps to Health's meals. */
function setRemindersShown(show) {
  const card = document.getElementById("remindersCard");
  const qa = document.getElementById("qaReminder");
  if (!card) return;
  card.hidden = !show;
  setRemindersOpen(show);
  if (qa) { qa.setAttribute("aria-expanded", show ? "true" : "false"); qa.classList.toggle("is-on", show); }
  if (show && card.scrollIntoView) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
document.getElementById("qaReminder").addEventListener("click", () => {
  setRemindersShown(document.getElementById("remindersCard").hidden);
});
document.getElementById("qaAddDay").addEventListener("click", () => {
  const p = document.getElementById("tlAddPanel");
  if (p.hidden) document.getElementById("tlAddBtn").click();
  setTimeout(() => { if (p.scrollIntoView) p.scrollIntoView({ behavior: "smooth", block: "center" }); }, 30);
});
document.getElementById("qaLogMeal").addEventListener("click", () => {
  if (!mealsOpen) {
    mealsOpen = true;
    try { localStorage.setItem("todayHub.mealsOpen", "1"); } catch (e) { /* ignore */ }
    applyMealsOpen();
  }
  gotoTab("health");
  renderHealth();
  setTimeout(() => {
    const card = document.getElementById("mealsCard");
    if (card && card.scrollIntoView) card.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 60);
});

/* v42: encrypted reminder inbox. Milo publishes reminders Sean asks
   for in chat to inbox.json in the (public) repo — but each one is
   sealed with a public key whose private half exists ONLY on this
   phone (generated in Setup below, kept in localStorage, never sent
   anywhere). Anyone reading the repo sees ciphertext. The app polls
   inbox.json on open, every ~45s while open, and whenever Sean comes
   back to it; new items are decrypted here and merged into Top
   reminders. Ids are remembered in state.inboxSeen, so a reminder
   Sean deletes in the app never resurrects. Crypto: per-item random
   AES-256-GCM key, wrapped with RSA-OAEP (SHA-256) to the phone's
   public key. */
const INBOX_PRIV_KEY = "todayHub.inboxPrivJwk";
const INBOX_PUB_KEY = "todayHub.inboxPubJwk";
let inboxPrivKey = null;
let inboxBusy = false;

function b64ToBuf(b64) {
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}
async function inboxLoadKey() {
  if (inboxPrivKey) return inboxPrivKey;
  try {
    const raw = localStorage.getItem(INBOX_PRIV_KEY);
    if (!raw) return null;
    inboxPrivKey = await crypto.subtle.importKey("jwk", JSON.parse(raw),
      { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
    return inboxPrivKey;
  } catch (e) { return null; }
}
async function inboxSetup() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["encrypt", "decrypt"]);
  const privJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const pubJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  localStorage.setItem(INBOX_PRIV_KEY, JSON.stringify(privJwk));
  localStorage.setItem(INBOX_PUB_KEY, JSON.stringify(pubJwk));
  inboxPrivKey = pair.privateKey;
  renderInboxBox(true);
  checkInbox();
}
function renderInboxBox(showKey) {
  // v43: no status text, no public-key button — once the inbox is set
  // up the whole box stays hidden and reminders just arrive. The box
  // only appears when there's no key yet (setup button), and in the
  // moment right after setup (so the key can be copied and sent).
  const box = document.getElementById("inboxBox");
  if (!box) return;
  const hasKey = !!localStorage.getItem(INBOX_PRIV_KEY);
  const setupBtn = document.getElementById("inboxSetupBtn");
  const keyWrap = document.getElementById("inboxKeyWrap");
  const pubTa = document.getElementById("inboxPubKey");
  if (!hasKey) {
    box.hidden = false; setupBtn.hidden = false; keyWrap.hidden = true;
    return;
  }
  if (showKey) {
    box.hidden = false; setupBtn.hidden = true; keyWrap.hidden = false;
    if (pubTa && !pubTa.value) { try { pubTa.value = localStorage.getItem(INBOX_PUB_KEY) || ""; } catch (e) {} }
    return;
  }
  box.hidden = true;
}
async function checkInbox() {
  if (inboxBusy) return;
  inboxBusy = true;
  try {
    const res = await fetch("inbox.json?ts=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    const items = (data && data.items) || [];
    if (!items.length) return;
    const seen = new Set(state.inboxSeen || []);
    const fresh = items.filter((it) => it && it.id && !seen.has(it.id)
      && !state.reminders.some((r) => r.id === it.id));
    if (!fresh.length) return;
    const priv = await inboxLoadKey();
    if (!priv) return; // not set up yet — leave items unseen so they merge after setup
    let merged = 0, touched = false;
    for (const it of fresh) {
      try {
        const aesRaw = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, priv, b64ToBuf(it.ek));
        const aesKey = await crypto.subtle.importKey("raw", aesRaw, { name: "AES-GCM" }, false, ["decrypt"]);
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(b64ToBuf(it.iv)) }, aesKey, b64ToBuf(it.ct));
        const text = new TextDecoder().decode(plain).trim();
        if (text) { state.reminders.push({ id: it.id, text, done: false }); merged++; }
      } catch (e) { /* sealed for a different key or corrupted — mark seen below so it isn't retried forever */ }
      seen.add(it.id); touched = true;
    }
    if (touched) {
      state.inboxSeen = Array.from(seen).slice(-500);
      save();
      if (merged) {
        const active = document.activeElement;
        const typing = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA") && active.type !== "checkbox";
        if (!typing) renderToday();
      }
    }
  } catch (e) { /* offline / no inbox yet — try again next poll */ }
  inboxBusy = false;
}
document.getElementById("inboxSetupBtn").addEventListener("click", () => { inboxSetup().catch(() => {}); });

document.getElementById("inboxCopyBtn").addEventListener("click", async (e) => {
  const ta = document.getElementById("inboxPubKey");
  try { await navigator.clipboard.writeText(ta.value); }
  catch (err) { ta.select(); document.execCommand("copy"); }
  const btn = e.currentTarget;
  const old = btn.textContent;
  btn.textContent = "Copied ✓";
  setTimeout(() => { btn.textContent = old; }, 1600);
});

/* v41: once-a-day welcome. The first open of each day shows a
   full-screen script greeting ("Good morning, Sean", Apple-style),
   then it fades on its own; a tap dismisses it sooner. The date is
   kept in a plain localStorage key (separate from app state) so the
   header ↻ reload — or any same-day reopen — doesn't bring it back. */
const GREET_KEY = "todayHub.lastGreeting";
function maybeShowGreeting() {
  const overlay = document.getElementById("greetOverlay");
  if (!overlay) return;
  const today = todayKey();
  try {
    if (localStorage.getItem(GREET_KEY) === today) return;
    localStorage.setItem(GREET_KEY, today);
  } catch (e) { return; }
  const h = new Date().getHours();
  const word = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  document.getElementById("greetText").textContent = word + ", Sean";
  document.getElementById("greetDate").textContent = prettyDate(new Date());
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add("is-in"));
  let gone = false;
  const dismiss = () => {
    if (gone) return; gone = true;
    overlay.classList.add("is-out");
    setTimeout(() => { overlay.hidden = true; }, 650);
  };
  overlay.addEventListener("click", dismiss);
  setTimeout(dismiss, 3400);
}

renderAll();
maybeShowGreeting();
renderInboxBox(false);
checkInbox();
setInterval(() => { if (!document.hidden) checkInbox(); }, 45000); // v119: no polling while in the background
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkInbox(); });
window.addEventListener("focus", checkInbox);
refreshLiveGames(true);
loadSleepData();
/* v63: Today's meals card collapses so Health's workout/run/sleep
   cards are reachable without scrolling past the whole meal plan.
   State persists per device; default is open. */
let mealsOpen = true; // v123: Health sections are always open
function applyMealsOpen() {
  const body = document.getElementById("mealsBody");
  const btn = document.getElementById("mealsToggle");
  if (!body || !btn) return;
  body.hidden = !mealsOpen;
  btn.textContent = mealsOpen ? "▾" : "▸";
  btn.setAttribute("aria-expanded", String(mealsOpen));
}
document.getElementById("mealsToggle").addEventListener("click", () => {
  mealsOpen = !mealsOpen;
  localStorage.setItem("todayHub.mealsOpen", mealsOpen ? "1" : "0");
  applyMealsOpen();
});
applyMealsOpen();

/* v66: Today's workout card is also collapsible (dropdown). Default
   is collapsed per Sean's request; the choice persists per device. */
let workoutOpen = true; // v123
function applyWorkoutOpen() {
  const body = document.getElementById("workoutBody");
  const btn = document.getElementById("workoutToggle");
  if (!body || !btn) return;
  body.hidden = !workoutOpen;
  btn.textContent = workoutOpen ? "▾" : "▸";
  btn.setAttribute("aria-expanded", String(workoutOpen));
}
document.getElementById("workoutToggle").addEventListener("click", () => {
  workoutOpen = !workoutOpen;
  localStorage.setItem("todayHub.workoutOpen", workoutOpen ? "1" : "0");
  applyWorkoutOpen();
});
applyWorkoutOpen();

/* v67: Cardio (formerly Running / sprints) and Sleep are dropdowns
   too — same pattern, collapsed by default, persisted per device. */
function wireCollapsible(toggleId, bodyId, storeKey) {
  let open = localStorage.getItem(storeKey) === "1";
  collapsibleOpeners[bodyId] = () => { // v116: programmatic open for deep links
    if (!open) { open = true; try { localStorage.setItem(storeKey, "1"); } catch (e) { /* ignore */ } apply(); }
  };
  const apply = () => {
    const body = document.getElementById(bodyId);
    const btn = document.getElementById(toggleId);
    if (!body || !btn) return;
    body.hidden = !open;
    if (btn.classList.contains("c2-past-head")) btn.classList.toggle("is-open", open); // v122: rich header keeps its markup
    else btn.textContent = open ? "▾" : "▸";
    btn.setAttribute("aria-expanded", String(open));
  };
  document.getElementById(toggleId).addEventListener("click", () => {
    open = !open;
    localStorage.setItem(storeKey, open ? "1" : "0");
    apply();
  });
  apply();
}
/* v123: Cardio and Sleep are always open now. */
wireCollapsible("pastToggle", "pastBody", "todayHub.pastOpen");

/* v91: drill collections collapse too — Sean doesn't want to
   scroll past 25+ drills to reach Past sessions. Default OPEN
   (it's the working area); his choice persists. */
(function wireDrillCollapse() {
  const btn = document.getElementById("dxToggle");
  const body = document.getElementById("dxBody");
  if (!btn || !body) return;
  let open = localStorage.getItem("todayHub.dxOpen") !== "0";
  const apply = () => {
    body.hidden = !open;
    btn.textContent = open ? "▾" : "▸";
    btn.setAttribute("aria-expanded", String(open));
  };
  btn.addEventListener("click", () => {
    open = !open;
    localStorage.setItem("todayHub.dxOpen", open ? "1" : "0");
    apply();
  });
  apply();
})();

document.getElementById("workoutWeekToggle").addEventListener("click", () => {
  const wk = document.getElementById("workoutWeek");
  const btn = document.getElementById("workoutWeekToggle");
  wk.hidden = !wk.hidden;
  btn.textContent = wk.hidden ? "Full routine ▾" : "Hide full routine ▴";
});

loadDrills();
loadNews();
loadPlanFeed();
loadCardioFeed();
loadSpendFeed();
// v52: meal photos live in an async script — repaint Health when
// they land so the cards pick them up.
(function () {
  let n = 0;
  const t = setInterval(() => {
    if (window.MEAL_IMGS) { clearInterval(t); renderHealth(); }
    else if (++n > 40) clearInterval(t);
  }, 250);
})();
startTodayClock();

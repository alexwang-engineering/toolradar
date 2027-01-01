"use strict";

// ToolRadar front end. Every tool is a dot on a radar: sector = category,
// distance = stars or points (log scale). The page keeps a few weekly
// snapshots (history.json) so it can show movement and step through weeks.
// The same file runs in the desktop app (local server + pywebview) and on the
// hosted GitHub Pages copy.

// ── Mode ──────────────────────────────────────────────────────
const HOSTED = location.hostname.endsWith(".github.io")
  || new URLSearchParams(location.search).has("hosted");
const TOOLS_URL = HOSTED ? "tools.json" : "/api/tools";
const HISTORY_URL = HOSTED ? "history.json" : "/api/history";
if (HOSTED) document.body.classList.add("hosted");
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ── Categories ────────────────────────────────────────────────
// Colours chosen for contrast on the dark background. Names cover categories
// that may only appear in older snapshots.
const CATS = {
  learn: { name: "Learning Resources", col: "#7bd389" },
  ai: { name: "AI & Productivity", col: "#f2b84b" },
  dev: { name: "Dev Tools & Libraries", col: "#6cc6e8" },
  mobile: { name: "Mobile & Desktop Apps", col: "#e889b5" },
  devops: { name: "DevOps & Infrastructure", col: "#a99cf0" },
  design: { name: "Design & Media", col: "#f08a5d" },
  security: { name: "Security & Privacy", col: "#8fd3c7" },
  data: { name: "Data & Analytics", col: "#d8d36a" },
};
const catName = (id) => CATS[id]?.name || id;
const catCol = (id) => CATS[id]?.col || "#9fb4ba";

// ── Last visit ────────────────────────────────────────────────
// The collection that was newest when you were last here. Only of use when more
// than one has come out since; otherwise "since the last collection" says it.
let seenKey = null;
try {
  seenKey = localStorage.getItem("toolradar-seen");
} catch (_) { /* no storage: every visit is the first */ }
function rememberVisit() {
  try { localStorage.setItem("toolradar-seen", S.steps.at(-1).key); } catch (_) {}
}
function lastVisit() {
  const i = S.steps.findIndex((st) => st.key === seenKey);
  return i >= 0 && i < S.steps.length - 2 ? S.steps[i] : null;
}
function newSince(visit) {
  const until = S.steps.slice(0, S.steps.indexOf(visit) + 1);
  return shown().list.filter((t) => !until.some((st) => st.tools.has(t.key)));
}

// ── Saved tools ───────────────────────────────────────────────
function loadSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem("toolradar-saved"));
    return Object.fromEntries(Object.entries(saved || {}).filter(([, name]) => typeof name === "string"));
  } catch (_) { return {}; }
}
function toggleSaved(tool) {
  const next = { ...S.saved };
  if (next[tool.key]) delete next[tool.key]; else next[tool.key] = tool.name;
  S.saved = next;
  if (!Object.keys(next).length) S.savedOnly = false;
  try { localStorage.setItem("toolradar-saved", JSON.stringify(next)); } catch (_) { toast("This browser does not keep saved tools"); }
  render();
  return !!next[tool.key];
}

// ── State ─────────────────────────────────────────────────────
const S = {
  data: null,          // tools.json as loaded
  steps: [],           // [{key, date, tools: Map(key → tool)}], oldest first; last = current
  step: 0,             // index into steps being shown
  cat: null,           // zoomed category id
  lang: null,          // language filter
  query: "",
  trails: true,
  compare: [],         // tool keys, at most 3
  focus: null,         // keyboard-focused tool key
  saved: loadSaved(),  // {key: name} of the tools you saved in this browser
  savedOnly: false,
  hnOnly: false,       // only tools shown on Hacker News
  comparing: false,    // the comparison is open in the drawer
  openKey: null,       // tool shown in the drawer
  showAll: false,
  sort: "rank",        // order of a category's list, a key of SORTS
  showAllNew: false,   // overview: every tool new since the last collection
};
let isWebview = false;
let pollTimer = null;
let playTimer = null;
let lastFocus = null;
let firstPaint = true;

// ── Helpers ───────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtNum = (n) =>
  n >= 999950 ? (n / 1e6).toFixed(1) + "M" : n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n ?? "–");
const gain = (n) => (n > 0 ? "+" : "−") + fmtNum(Math.abs(n));
const unit = (t) => (t.hn ? "points" : "stars");
const isWebUrl = (u) => typeof u === "string" && /^https?:\/\//.test(u);
const fmtDate = (d, opts = { day: "numeric", month: "short", year: "numeric" }) =>
  localDate(d).toLocaleDateString("en-GB", opts);
// A date without a time means that day here, not midnight in London.
const localDate = (d) => new Date(/^\d{4}-\d\d-\d\d$/.test(d) ? `${d}T12:00` : d);
// Whole days between two dates on the calendar.
const daysBetween = (a, b) => Math.round((new Date(b).setHours(12, 0, 0, 0) - new Date(a).setHours(12, 0, 0, 0)) / 86400000);

let toastTimer;
function toast(msg, ms = 3000) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}
function announce(msg) { $("announce").textContent = msg; }

// A stable 0–1 number per tool, so a tool keeps its angle from week to week.
function hash01(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
}

// How a tool changed since the collection before the one shown. "new" only
// when the tool was missing from that collection; with no earlier collection
// (the first week) there is nothing to compare, so nothing is shown.
function changeText(t) {
  if (!t || t.was === undefined || t.was === "none") return { txt: "", cls: "" };
  if (t.was === "absent") return { txt: "new", cls: "new" };
  if (t.was === "back") return { txt: "back", cls: "new" };
  if (t.was === "moved") return { txt: "moved in", cls: "new" };
  const rc = t.rc;
  if (rc > 0) return { txt: `up ${rc}`, cls: "up" };
  if (rc < 0) return { txt: `down ${-rc}`, cls: "down" };
  return { txt: "", cls: "" };
}

function openUrl(url) {
  if (!isWebUrl(url)) return;
  if (window.pywebview) window.pywebview.api.open_tool_url(url, "");
  else window.open(url, "_blank", "noopener,noreferrer");
}

async function copyCmd(text, done = "Copied") {
  try {
    if (window.pywebview) await pywebview.api.copy_to_clipboard(text);
    else await navigator.clipboard.writeText(text);
    toast(done);
  } catch (_) {
    toast("Select the text and copy it by hand");
  }
}

// Commands built from the repository's name and language. The package can have
// another name, and a package of this name can belong to someone else, so the
// panel says that they are guesses. Cloning always gets the right code.
function installGuesses(lang, repo, owner) {
  const pkg = repo.replace(/[_\s]+/g, "-").toLowerCase();
  return {
    Python: [`pipx install ${pkg}`, `pip install ${pkg}`],
    "Jupyter Notebook": [`pip install ${pkg}`],
    JavaScript: [`npx ${pkg}`, `npm install ${pkg}`],
    TypeScript: [`npx ${pkg}`, `npm install ${pkg}`],
    Rust: [`cargo install ${pkg}`],
    Go: [`go install github.com/${owner}/${repo}@latest`],
    Ruby: [`gem install ${pkg}`],
  }[lang] || [];
}

function detectWebview() {
  const check = () => {
    try { pywebview.api.is_app().then((v) => { isWebview = !!v; }); } catch (_) {}
  };
  if (window.pywebview) check();
  else window.addEventListener("pywebviewready", check, { once: true });
}

// ── Data ──────────────────────────────────────────────────────
function weekKey(dateStr) {
  const d = new Date(dateStr);
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((t - y0) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(wk).padStart(2, "0")}`;
}

function stepFromData(data) {
  const tools = new Map();
  for (const c of data.categories) {
    for (const t of c.tools) {
      const key = t.url || t.name;
      tools.set(key, {
        key, name: t.name, score: t.score || 0, rank: t.rank, cat: c.id,
        lang: (t.tags || [])[0] || null, hn: t.source === "HackerNews",
        talk: /^hn_\d+$/.test(t.id || "") ? `https://news.ycombinator.com/item?id=${t.id.slice(3)}` : null,
        source: t.source, desc: t.description || "", url: t.url, tags: t.tags || [],
      });
    }
  }
  return { key: weekKey(data.last_updated || Date.now()), date: data.last_updated, tools, live: true };
}

function stepFromSnapshot(w) {
  const tools = new Map();
  for (const [key, [name, score, rank, cat, lang, unit]] of Object.entries(w.tools || {})) {
    tools.set(key, {
      key, name, score: score || 0, rank, cat, lang,
      hn: unit ? unit === "points" : !/^https?:\/\/github\.com\//.test(key), url: key, desc: "", tags: lang ? [lang] : [],
    });
  }
  return { key: w.week, date: w.date, tools, live: false };
}

async function loadData() {
  try {
    const r = await fetch(TOOLS_URL, { cache: "no-cache" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    S.data = await r.json();
  } catch (e) {
    S.data = null;
    $("emptyTitle").textContent = "The list did not load";
    $("retryBtn").classList.remove("hidden");
    $("emptyText").textContent = HOSTED
      ? "Check the connection, then try again."
      : `The list could not be loaded (${e.message}). Collect it now.`;
  }
  if (!S.data?.categories?.length) { $("empty").classList.remove("hidden"); return; }
  $("empty").classList.add("hidden");
  $("retryBtn").classList.add("hidden");

  let weeks = [];
  try {
    const r = await fetch(HISTORY_URL, { cache: "no-cache" });
    if (r.ok) weeks = (await r.json()).weeks || [];
  } catch (_) { /* history is optional */ }

  const current = stepFromData(S.data);
  S.steps = weeks.filter((w) => w.week !== current.key).map(stepFromSnapshot);
  S.steps.sort((a, b) => new Date(a.date) - new Date(b.date));
  S.steps.push(current);
  S.step = S.steps.length - 1;

  readHash();
  render();
  rememberVisit();
}

// Tools of the shown week, with rank change and previous score computed
// against the week before it.
let lastShown = {};
function shown() {
  // Asked for several times per redraw; the answer only depends on these two.
  if (lastShown.steps !== S.steps || lastShown.step !== S.step) lastShown = { steps: S.steps, step: S.step, answer: compareWithBefore() };
  return lastShown.answer;
}
function compareWithBefore() {
  const cur = S.steps[S.step];
  const prev = S.steps[S.step - 1];
  const earlier = S.steps.slice(0, Math.max(0, S.step - 1));
  const latest = S.steps[S.steps.length - 1].tools;
  const list = [...cur.tools.values()].map((t) => {
    const p = prev?.tools.get(t.key);
    const live = latest.get(t.key);
    return {
      ...live, ...t,
      desc: t.desc || live?.desc || "",
      tags: t.tags?.length ? t.tags : live?.tags || [],
      source: t.source || live?.source,
      prevScore: p && p.cat === t.cat ? p.score : null,
      gained: p && p.hn === t.hn ? t.score - p.score : null,
      rc: prev ? (p && p.cat === t.cat ? p.rank - t.rank : null) : null,
      // none: no earlier collection; absent: never seen before; back: seen, but
      // not in the collection before this one; moved: in another
      // category then; same: same category (rc says how far it moved).
      was: !prev ? "none" : !p ? (earlier.some((st) => st.tools.has(t.key)) ? "back" : "absent") : p.cat !== t.cat ? "moved" : "same",
      prevCat: p?.cat ?? null,
      prevRank: p?.rank ?? null,
    };
  });
  const order = Object.keys(CATS);
  const cats = [...new Set(list.map((t) => t.cat))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { list, cats, prev };
}

function matches(t) {
  if (S.lang && t.lang !== S.lang) return false;
  if (S.hnOnly && !t.hn) return false;
  if (S.savedOnly && !S.saved[t.key]) return false;
  if (!S.query) return true;
  const all = [t.name, t.desc, catName(t.cat), ...(t.tags || [])].join("\n").toLowerCase();
  return words().every((w) => all.includes(w));
}
const words = () => S.query.toLowerCase().split(/\s+/).filter(Boolean);
const inName = (t) => words().every((w) => t.name.toLowerCase().includes(w));
const filtering = () => !!(S.query || S.lang || S.savedOnly || S.hnOnly);

const narrowView = () => window.innerWidth < 600;

// ── Geometry ──────────────────────────────────────────────────
// SVG units, viewBox 800 × 720. Overview: a full circle. Zoomed: one category
// opened into a wide fan so its dots spread out and can carry names.
const VIEW = {
  full: { cx: 400, cy: 360, r: 290 },
  fan: { cx: 400, cy: 650, r: 470, a0: -Math.PI * 0.86, a1: -Math.PI * 0.14 },
};
const INNER = 0.12;
let SCALE = { lo: 0, span: 1 };

// The newest list sets the scale, so dots do not jump when the week changes. The
// smallest twentieth is left out and sits on the inner edge: one post with 40
// points among tools with 50,000 stars squeezed everything into the outer ring.
function scaleOf(belongs) {
  const logs = (steps) => steps.flatMap((st) => [...st.tools.values()].filter(belongs).map((t) => Math.log10(Math.max(1, t.score || 1)))).sort((a, b) => a - b);
  const now = logs(S.steps.slice(-1)), all = logs(S.steps);
  const low = now.length ? now : all;
  const lo = low[Math.floor(low.length / 20)] ?? 0, hi = all.at(-1) ?? 0;
  return { lo, span: hi - lo || 1 };
}
const along = (score, sc, inner) => inner + (1 - inner) * Math.max(0, (Math.log10(Math.max(1, score || 1)) - sc.lo) / sc.span);
function computeScale() { SCALE = scaleOf(() => true); }
const radial = (score) => along(score, SCALE, INNER);

// When one category is open, its own score range fills the fan.
const FAN_INNER = 0.22;
const computeLocalScale = (cat) => scaleOf((t) => t.cat === cat);
let LOCAL = null;
const radialIn = (score) => along(score, LOCAL || SCALE, FAN_INNER);

function sectorOf(cat, cats) {
  const i = cats.indexOf(cat), n = cats.length;
  return [(i / n) * 2 * Math.PI - Math.PI / 2, ((i + 1) / n) * 2 * Math.PI - Math.PI / 2];
}

function place(t, score, cats) {
  const f = 0.08 + 0.84 * hash01(t.key);
  if (S.cat) {
    const v = VIEW.fan;
    const a = v.a0 + (v.a1 - v.a0) * f;
    const r = v.r * radialIn(score);
    return [v.cx + r * Math.cos(a), v.cy + r * Math.sin(a)];
  }
  const v = VIEW.full;
  const [a0, a1] = sectorOf(t.cat, cats);
  const a = a0 + (a1 - a0) * f;
  const r = v.r * radial(score);
  return [v.cx + r * Math.cos(a), v.cy + r * Math.sin(a)];
}

// ── Render ────────────────────────────────────────────────────
function render() {
  // Redrawing replaces the buttons, so the one in use gets its focus back.
  const used = document.activeElement;
  const attr = ["cat", "lang", "key"].find((a) => used?.dataset?.[a]);
  const box = attr && used.closest("#legend, #langs, #panel");
  const again = box && `#${box.id} [data-${attr}="${CSS.escape(used.dataset[attr])}"]`;
  computeScale();
  renderMeta();
  renderControls();
  renderRadar();
  renderLegend();
  renderLangs();
  renderPanel();
  renderTray();
  writeHash();
  firstPaint = false;
  if (again) document.querySelector(again)?.focus();
}

function renderMeta() {
  const el = $("meta");
  const st = S.steps[S.step];
  const total = st.tools.size;
  const when = localDate(st.date);
  const date = fmtDate(when, { day: "numeric", month: "long", year: "numeric" });
  if (!st.live) {
    el.classList.remove("stale");
    el.innerHTML = `${total} developer tools, as collected on ${esc(date)}. <button class="link" id="toLatest" type="button">Back to the latest list</button>`;
    return;
  }
  const days = daysBetween(when, Date.now());
  const ago = days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
  el.classList.toggle("stale", days >= 8);
  el.innerHTML = `${total} developer tools, collected on ${esc(date)} (${ago}).`
    + (days >= 8 ? ` <b>This list is older than a week.</b>` : "")
    + (HOSTED ? " A new list is collected every Monday and Thursday." : "");
}

function renderControls() {
  const n = S.steps.length;
  $("weeks").classList.toggle("hidden", n < 2);
  $("trailBtn").classList.toggle("hidden", S.step === 0);
  $("weeks").classList.remove("pending");
  $("trailBtn").classList.remove("pending");
  $("side").classList.remove("pending");
  const range = $("weekRange");
  range.max = String(n - 1);
  range.value = String(S.step);
  const st = S.steps[S.step];
  $("weekLabel").textContent = fmtDate(st.date) + (st.live ? " (latest)" : "");
  range.setAttribute("aria-valuetext", $("weekLabel").textContent);
  $("trailBtn").setAttribute("aria-pressed", String(S.trails));
  $("backBtn").classList.toggle("hidden", !S.cat);
  const saved = Object.keys(S.saved).length;
  $("savedBtn").classList.toggle("hidden", !saved);
  $("savedBtn").textContent = `Saved ${saved}`;
  $("savedBtn").setAttribute("aria-pressed", String(S.savedOnly));
}

function renderRadar() {
  const { list, cats, prev } = shown();
  const svg = $("radar");
  if (S.cat && !cats.includes(S.cat)) S.cat = null;
  LOCAL = S.cat ? computeLocalScale(S.cat) : null;
  svg.classList.toggle("zoomed", !!S.cat);
  svg.classList.toggle("dim", filtering());

  // Grid and sector labels.
  let grid = "", labels = "";
  if (S.cat) {
    const v = VIEW.fan, col = catCol(S.cat);
    const arc = (r) => {
      const [x0, y0] = [v.cx + r * Math.cos(v.a0), v.cy + r * Math.sin(v.a0)];
      const [x1, y1] = [v.cx + r * Math.cos(v.a1), v.cy + r * Math.sin(v.a1)];
      return `M${x0},${y0} A${r},${r} 0 0 1 ${x1},${y1}`;
    };
    const [ex0, ey0] = [v.cx + v.r * Math.cos(v.a0), v.cy + v.r * Math.sin(v.a0)];
    const [ex1, ey1] = [v.cx + v.r * Math.cos(v.a1), v.cy + v.r * Math.sin(v.a1)];
    grid += `<path class="sector on" style="--c:${col}" d="M${v.cx},${v.cy} L${ex0},${ey0} A${v.r},${v.r} 0 0 1 ${ex1},${ey1} Z"/>`;
    [0.22, 0.5, 0.75, 1].forEach((k) => { grid += `<path class="grid" d="${arc(v.r * k)}"/>`; });
    grid += `<line class="grid" x1="${v.cx}" y1="${v.cy}" x2="${ex0}" y2="${ey0}"/><line class="grid" x1="${v.cx}" y1="${v.cy}" x2="${ex1}" y2="${ey1}"/>`;
    labels += `<text class="fan-title" x="${v.cx}" y="${v.cy + 30}" text-anchor="middle" fill="${col}">${esc(catName(S.cat))}</text>`;
    // Scale notes along the left edge, from the real score range.
    [0.5, 1].forEach((k) => {
      const score = Math.pow(10, LOCAL.lo + ((k - FAN_INNER) / (1 - FAN_INNER)) * LOCAL.span);
      const r = v.r * k;
      labels += `<text class="scale" x="${(v.cx + r * Math.cos(v.a0) + 10).toFixed(1)}" y="${(v.cy + r * Math.sin(v.a0) - 8).toFixed(1)}" text-anchor="start">${fmtNum(Math.round(score))}</text>`;
    });
  } else {
    const v = VIEW.full;
    [0.25, 0.5, 0.75, 1].forEach((k) => { grid += `<circle class="grid" cx="${v.cx}" cy="${v.cy}" r="${v.r * k}"/>`; });
    cats.forEach((id) => {
      const [a0, a1] = sectorOf(id, cats);
      const [x0, y0] = [v.cx + v.r * Math.cos(a0), v.cy + v.r * Math.sin(a0)];
      const [x1, y1] = [v.cx + v.r * Math.cos(a1), v.cy + v.r * Math.sin(a1)];
      grid += `<line class="grid" x1="${v.cx}" y1="${v.cy}" x2="${x0}" y2="${y0}"/>`;
      grid += `<path class="sector" style="--c:${catCol(id)}" data-cat="${esc(id)}" d="M${v.cx},${v.cy} L${x0},${y0} A${v.r},${v.r} 0 0 1 ${x1},${y1} Z"><title>${esc(catName(id))}</title></path>`;
      const am = (a0 + a1) / 2;
      const [lx, ly] = [v.cx + (v.r + 26) * Math.cos(am), v.cy + (v.r + 26) * Math.sin(am)];
      const anchor = Math.cos(am) > 0.2 ? "start" : Math.cos(am) < -0.2 ? "end" : "middle";
      const name = narrowView() ? catName(id).split(" & ")[0] : catName(id);
      labels += `<text class="lbl" data-cat="${esc(id)}" x="${lx}" y="${ly}" text-anchor="${anchor}" dominant-baseline="middle"><title>${esc(catName(id))}</title>${esc(name)}</text>`;
    });
  }
  $("radarGrid").innerHTML = grid;
  $("radarLabels").innerHTML = labels;

  // Dots: keyed elements so positions animate between weeks and zoom levels.
  const layer = $("radarDots");
  const visible = list.filter((t) => !S.cat || t.cat === S.cat);
  const keep = new Set();
  const drawn = new Map([...layer.children].map((g) => [g.dataset.key, g]));
  const pos = new Map();
  visible.forEach((t) => {
    const [x, y] = place(t, t.score, cats);
    pos.set(t.key, [x, y]);
    keep.add(t.key);
    let g = drawn.get(t.key);
    if (!g) {
      g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute("class", "pt enter");
      g.dataset.key = t.key;
      g.innerHTML = `<circle class="halo" r="10"/><circle class="dot" r="4"/>`;
      g.style.transform = `translate(${x}px, ${y}px)`;
      layer.appendChild(g);
      requestAnimationFrame(() => requestAnimationFrame(() => g.classList.remove("enter")));
    }
    g.style.setProperty("--c", catCol(t.cat));
    g.style.transform = `translate(${x}px, ${y}px)`;
    g.classList.toggle("climb", t.rc > 0);
    g.classList.toggle("match", filtering() && matches(t));
    g.classList.toggle("picked", S.compare.includes(t.key));
    g.classList.toggle("focus", S.focus === t.key);
    g.querySelector(".halo").setAttribute("r", String(6 + Math.min(Math.max(t.rc || 0, 0), 10)));
    if (firstPaint && !REDUCED) {
      // Light each dot as the sweep line passes its angle.
      const angle = Math.atan2(y - VIEW.full.cy, x - VIEW.full.cx);
      const turn = ((angle + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI);
      g.style.setProperty("--delay", `${(turn * 1.4).toFixed(2)}s`);
    }
  });
  layer.querySelectorAll("g.pt").forEach((g) => { if (!keep.has(g.dataset.key)) g.remove(); });
  if (firstPaint && !REDUCED && !S.cat) {
    svg.classList.add("sweep");
    setTimeout(() => svg.classList.remove("sweep"), 2200);
  }

  // Trails: from the previous week's score to this week's, along the same angle.
  let trails = "";
  if (S.trails && prev) {
    visible.forEach((t) => {
      const rad = S.cat ? radialIn : radial;
      if (t.prevScore == null || Math.abs(rad(t.prevScore) - rad(t.score)) < 0.004) return;
      const [x0, y0] = place(t, t.prevScore, cats);
      const [x1, y1] = pos.get(t.key);
      trails += `<line class="trail" x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${catCol(t.cat)}"/>`;
    });
  }
  $("radarTrails").innerHTML = trails;

  // Names next to dots when zoomed: the ten largest, plus the focused one.
  let names = "";
  if (S.cat) {
    const top = [...visible].sort((a, b) => b.score - a.score).slice(0, 10).map((t) => t.key);
    if (S.focus && !top.includes(S.focus)) top.push(S.focus);
    const boxes = [];
    const order = [...visible].filter((t) => top.includes(t.key))
      .sort((a, b) => (b.key === S.focus) - (a.key === S.focus) || b.score - a.score);
    order.forEach((t) => {
      const [x, y] = pos.get(t.key);
      const label = t.name.split("/").pop();
      const size = narrowView() ? 26 : 15;   // drawn at less than half size on a phone
      const w = label.length * size * 0.54 + 4;
      const left = x > VIEW.fan.cx;
      const x0 = left ? x - 10 - w : x + 10;
      const box = [x0, y - size * 0.7, x0 + w, y + size * 0.5];
      if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return;
      boxes.push(box);
      names += `<text class="name" x="${(left ? x - 10 : x + 10).toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${left ? "end" : "start"}">${esc(label)}</text>`;
    });
  }
  $("radarNames").innerHTML = names;
  S._pos = pos;
  S._visible = visible;
}

function renderLegend() {
  const { cats } = shown();
  $("legend").innerHTML = cats.map((id) =>
    `<button type="button" style="--c:${catCol(id)}" data-cat="${esc(id)}" aria-pressed="${S.cat === id}"><i></i>${esc(catName(id))}</button>`
  ).join("");
}

function renderLangs() {
  const { list } = shown();
  const counts = new Map();
  list.forEach((t) => { if (t.lang && (!S.cat || t.cat === S.cat)) counts.set(t.lang, (counts.get(t.lang) || 0) + 1); });
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (S.lang && !top.some(([l]) => l === S.lang)) top.push([S.lang, counts.get(S.lang) || 0]);
  const posts = list.filter((t) => t.hn && (!S.cat || t.cat === S.cat)).length;
  $("hnBtn").classList.toggle("hidden", !posts && !S.hnOnly);
  $("hnBtn").innerHTML = `Hacker News <span>${posts}</span>`;
  $("hnBtn").setAttribute("aria-pressed", String(S.hnOnly));
  $("langs").innerHTML = !top.length ? "" : `<span class="langs__label">Language</span>` + top.map(([l, n]) =>
    `<button type="button" class="chip" data-lang="${esc(l)}" aria-pressed="${S.lang === l}">${esc(l)} <span>${n}</span></button>`
  ).join("");
}

function row(t, i, number = fmtNum(t.score)) {
  const ch = changeText(t);
  return `<li><button type="button" data-key="${esc(t.key)}">
    <span class="n">${i + 1}</span>
    <span><b>${esc(t.name)}</b><small>${esc(t.desc || catName(t.cat))}</small></span>
    <span class="s">${number}<em class="${ch.cls}">${ch.txt}</em></span>
  </button></li>`;
}

// One of the three best tools of each category, another one every day. The list
// itself only changes twice a week, so the day is counted here.
function pickOfTheDay(list) {
  const best = list.filter((t) => t.rank <= 3).sort((a, b) => hash01(a.key) - hash01(b.key));
  const d = new Date();
  return best[Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000) % best.length];
}

const SORTS = {
  rank: ["Most stars or points", (a, b) => a.rank - b.rank],
  climb: ["Climbed the most", (a, b) => (b.rc ?? -99) - (a.rc ?? -99) || a.rank - b.rank],
  gain: ["Gained the most", (a, b) => (b.gained ?? -1e9) - (a.gained ?? -1e9) || a.rank - b.rank],
  name: ["Name", (a, b) => a.name.localeCompare(b.name, "en")],
};

function renderPanel() {
  const p = $("panel");
  const { list, prev } = shown();
  const since = prev ? `since ${fmtDate(prev.date, { day: "numeric", month: "long" })}` : "since the last collection";
  if (filtering()) {
    const hits = list.filter((t) => (!S.cat || t.cat === S.cat) && matches(t)).sort((a, b) => inName(b) - inName(a) || b.score - a.score);
    const gone = S.savedOnly ? Object.entries(S.saved).filter(([key]) => !list.some((t) => t.key === key)) : [];
    const what = [S.savedOnly && "your saved tools", S.hnOnly && "Hacker News", S.query && `“${esc(S.query)}”`, S.lang && esc(S.lang)].filter(Boolean).join(" in ");
    announce(`${hits.length} ${hits.length === 1 ? "match" : "matches"}`);
    p.innerHTML = `<h2>${hits.length} ${hits.length === 1 ? "match" : "matches"}</h2>
      <p class="sub">for ${what}, ${S.cat ? `in ${esc(catName(S.cat))}` : "across every category"}</p>`
      + (hits.length ? `<ul class="list">${(S.showAll ? hits : hits.slice(0, 20)).map((t, i) => row(t, i)).join("")}</ul>`
          + (hits.length > 20 ? `<button class="more" type="button" id="more">${S.showAll ? "Show the first 20" : `Show all ${hits.length}`}</button>` : "")
                     : `<p class="sub">Try a shorter word, or another language.</p>`)
      + (gone.length ? `<h2 class="side__sub">Saved, not on this list</h2><ul class="list">${gone.map(([key, name]) =>
        `<li><a class="gone" ${isWebUrl(key) ? `href="${esc(key)}" target="_blank" rel="noopener noreferrer"` : ""}>${esc(name)}</a></li>`).join("")}</ul>` : "") + (hits.length ? DOWNLOAD : "");
    return;
  }
  if (S.cat) {
    const tools = list.filter((t) => t.cat === S.cat).sort(SORTS[S.sort][1]);
    const shownList = S.showAll ? tools : tools.slice(0, 10);
    p.innerHTML = `<h2>${esc(catName(S.cat))}</h2>
      <p class="sub">${tools.length} tools. Changes are ${since}.</p>
      <label class="sort">Order <select id="sort">${Object.entries(SORTS).map(([k, [label]]) => `<option value="${k}"${k === S.sort ? " selected" : ""}>${label}</option>`).join("")}</select></label>
      <ul class="list">${shownList.map((t, i) => row(t, i)).join("")}</ul>`
      + (tools.length > 10 ? `<button class="more" type="button" id="more">${S.showAll ? "Show the first 10" : `Show all ${tools.length}`}</button>` : "") + DOWNLOAD;
    return;
  }
  const st = S.steps[S.step];
  const s = st.live ? pickOfTheDay(list) : null;
  const climbers = list.filter((t) => t.rc > 0).sort((a, b) => b.rc - a.rc || b.score - a.score).slice(0, 8);
  const gaining = list.filter((t) => t.gained > 0).sort((a, b) => b.gained - a.gained).slice(0, 5);
  const visit = st.live ? lastVisit() : null;
  const fresh = (visit ? newSince(visit) : list.filter((t) => t.was === "absent")).sort((a, b) => b.score - a.score);
  p.innerHTML = (s ? `<div class="pick">
      <small>Pick of the day</small>
      <b>${esc(s.name)}</b>
      <p>${esc(s.desc)}</p>
      <div class="row"><button class="btn" type="button" data-key="${esc(s.key)}">See this tool</button><span class="sub">${esc(catName(s.cat))}, ${fmtNum(s.score)} ${unit(s)}</span></div>
    </div>` : "")
    + `<h2 class="side__sub">Climbing ${since}</h2>`
    + (climbers.length ? `<ul class="list">${climbers.map((t, i) => row(t, i)).join("")}</ul>`
                       : `<p class="sub">${prev ? "Nothing climbed in its category." : "Movement shows from the second collection onwards."}</p>`)
    + (gaining.length ? `<h2 class="side__sub">Most gained ${since}</h2>
      <ul class="list" id="gaining">${gaining.map((t, i) => row(t, i, gain(t.gained))).join("")}</ul>` : "")
    + (fresh.length ? `<h2 class="side__sub">${fresh.length} new ${visit ? `since your last visit (${fmtDate(visit.date, { day: "numeric", month: "long" })})` : since}</h2>
      <ul class="list">${(S.showAllNew ? fresh : fresh.slice(0, 8)).map((t, i) => row(t, i)).join("")}</ul>`
      + (fresh.length > 8 ? `<button class="more" type="button" id="moreNew">${S.showAllNew ? "Show the top 8" : `Show all ${fresh.length} new tools`}</button>` : "") : "");
}

function renderTray() {
  $("tray").classList.toggle("hidden", !S.compare.length);
  $("trayItems").innerHTML = S.compare.map((k) => {
    const t = findTool(k);
    // Let "owner/repo" names wrap after the slash on narrow screens.
    return `<span class="tray__item" style="--c:${catCol(t?.cat)}"><i></i><span>${esc(t?.name || k).replace(/\//g, "/<wbr>")}</span><button type="button" data-remove="${esc(k)}" aria-label="Remove ${esc(t?.name || k)} from the comparison">×</button></span>`;
  }).join("");
  $("compareBtn").disabled = S.compare.length < 2;
  $("compareBtn").textContent = S.compare.length < 2 ? "Add one more to compare" : `Compare ${S.compare.length}`;
}

// ── Download ──────────────────────────────────────────────────
const DOWNLOAD = `<button class="more" type="button" id="csv">Download this list (CSV)</button>`;

// Names and descriptions come from strangers: a cell that starts like a formula
// gets a quote mark in front, so a spreadsheet shows it instead of running it.
const csvCell = (v) => {
  const s = String(v ?? "");
  return `"${(typeof v === "string" && /^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`;
};
function listAsCsv() {
  const tools = shown().list.filter((t) => (!S.cat || t.cat === S.cat) && matches(t)).sort((a, b) => b.score - a.score);
  const rows = tools.map((t) => [t.name, catName(t.cat), t.rank, t.score, unit(t), t.gained, t.lang, t.url, t.desc]);
  return [["Name", "Category", "Rank", "Score", "Unit", "Gained", "Language", "Address", "Description"], ...rows]
    .map((r) => r.map(csvCell).join(",")).join("\r\n");
}
function downloadCsv() {
  if (window.pywebview) { copyCmd(listAsCsv(), "List copied; paste it into a spreadsheet"); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff", listAsCsv()], { type: "text/csv" }));
  a.download = `toolradar-${S.steps[S.step].key}${S.cat ? "-" + S.cat : ""}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ── Linked highlight (list ↔ radar) ───────────────────────────
const tip = $("tip");
function clearHot() {
  $("radarDots").querySelectorAll("g.hot").forEach((x) => x.classList.remove("hot"));
  document.querySelectorAll(".list button.hot").forEach((x) => x.classList.remove("hot"));
}
function showTip(key) {
  clearHot();
  const g = $("radarDots").querySelector(`g[data-key="${CSS.escape(key)}"]`);
  const t = S._visible?.find((x) => x.key === key);
  if (!g || !t) { tip.classList.remove("show"); return; }
  g.classList.add("hot");
  document.querySelectorAll(`.list button[data-key="${CSS.escape(key)}"]`).forEach((b) => b.classList.add("hot"));
  const wrap = $("radarWrap").getBoundingClientRect();
  const box = g.querySelector(".dot").getBoundingClientRect();
  tip.innerHTML = `<b>${esc(t.name)}</b><span>${fmtNum(t.score)} ${unit(t)}</span>`;
  // Centre the tip on the dot, but keep it inside the radar so it never makes
  // the page wider than a phone screen.
  const half = tip.offsetWidth / 2;
  const centre = box.left + box.width / 2 - wrap.left;
  tip.style.left = `${Math.max(half + 4, Math.min(wrap.width - half - 4, centre))}px`;
  tip.style.top = `${box.top - wrap.top}px`;
  tip.classList.add("show");
}
function hideTip() { tip.classList.remove("show"); clearHot(); }

// ── Actions ───────────────────────────────────────────────────
function setCat(id) {
  S.cat = S.cat === id ? null : id;
  S.showAll = false;
  S.focus = null;
  if (S.cat) { S.query = ""; $("search").value = ""; }
  render();
  announce(S.cat ? `${catName(S.cat)}: ${S._visible.length} tools. Use the arrow keys on the radar to move between them.` : "All categories");
}

function setStep(i) {
  S.step = Math.max(0, Math.min(S.steps.length - 1, i));
  render();
}

function toggleCompare(key) {
  if (S.compare.includes(key)) S.compare = S.compare.filter((k) => k !== key);
  else if (S.compare.length >= 3) { toast("You can compare up to three tools"); return false; }
  else S.compare = [...S.compare, key];
  renderTray(); renderRadar(); writeHash();
  return true;
}

// ── Keyboard (radar) ──────────────────────────────────────────
// Left/right move around the circle (or across the fan); up/down move to the
// nearest tool further out or further in. Enter opens, Escape steps back.
function keyMove(dir) {
  const vis = S._visible || [];
  if (!vis.length) return;
  const { cx, cy } = S.cat ? VIEW.fan : VIEW.full;
  const polar = vis.map((t) => {
    const [x, y] = S._pos.get(t.key);
    return { t, a: (Math.atan2(y - cy, x - cx) + 2.5 * Math.PI) % (2 * Math.PI), r: Math.hypot(x - cx, y - cy) };
  });
  const cur = polar.find((p) => p.t.key === S.focus);
  let next;
  if (!cur) next = [...polar].sort((a, b) => b.r - a.r)[0];
  else if (dir === "left" || dir === "right") {
    const sorted = [...polar].sort((a, b) => a.a - b.a);
    const i = sorted.indexOf(cur);
    next = sorted[(i + (dir === "right" ? 1 : -1) + sorted.length) % sorted.length];
  } else {
    const cost = (p) => Math.abs(p.a - cur.a) * 300 + Math.abs(p.r - cur.r);
    const near = polar.filter((p) => p !== cur && (dir === "up" ? p.r > cur.r : p.r < cur.r)).sort((a, b) => cost(a) - cost(b));
    next = near[0] || cur;
  }
  S.focus = next.t.key;
  renderRadar();
  showTip(S.focus);
  const t = next.t, ch = changeText(t);
  announce(`${t.name}, ${fmtNum(t.score)} ${unit(t)}, ${catName(t.cat)}, rank ${t.rank}${ch.txt ? ", " + ch.txt : ""}. Press Enter for details.`);
}

// ── Detail drawer and comparison ──────────────────────────────
function findTool(key) {
  return shown().list.find((t) => t.key === key)
    || [...S.steps].reverse().map((st) => st.tools.get(key)).find(Boolean);
}

function sparkline(key, w = 220, h = 44) {
  const pts = S.steps.map((st) => st.tools.get(key)?.score ?? null);
  const vals = pts.filter((v) => v != null);
  if (vals.length < 2) return "";
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const xs = (i) => 4 + (i / (pts.length - 1)) * (w - 8);
  const ys = (v) => h - 6 - ((v - lo) / span) * (h - 12);
  let d = "", pen = false;
  pts.forEach((v, i) => {
    if (v == null) { pen = false; return; }
    d += `${pen ? "L" : "M"}${xs(i).toFixed(1)},${ys(v).toFixed(1)} `;
    pen = true;
  });
  const last = pts.length - 1;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Over ${vals.length} collections, from ${fmtNum(vals[0])} to ${fmtNum(vals[vals.length - 1])}"><path d="${d}"/>${pts[last] != null ? `<circle cx="${xs(last).toFixed(1)}" cy="${ys(pts[last]).toFixed(1)}" r="3"/>` : ""}</svg>`;
}

// The list on the right at the moment a tool was opened, for Previous and Next.
let walk = [];

function openDrawer(key, focusId) {
  const tool = findTool(key);
  if (!tool) return;
  if ($("drawer").classList.contains("hidden")) lastFocus = document.activeElement;
  if (!S.openKey) walk = [...new Set([...$("panel").querySelectorAll(".list button[data-key]")].map((b) => b.dataset.key))];
  const at = walk.indexOf(key);
  S.openKey = key;
  writeHash();
  const ch = changeText(tool);
  const was = {
    absent: "not collected",
    back: "not collected",
    moved: `#${tool.prevRank} in ${catName(tool.prevCat)}`,
    same: `#${tool.prevRank}`,
  }[tool.was] || "–";
  const gh = (tool.url || "").match(/^https?:\/\/github\.com\/([^/?#]+)\/([^/?#]+?)(?:\.git)?\/?$/);
  const repo = gh ? gh[2] : null;
  // A list of links has nothing to install.
  const guesses = repo && tool.cat !== "learn" ? installGuesses(tool.lang, repo, gh[1]) : [];
  const cmd = (c) => `<div class="cmd"><code tabindex="0">${esc(c)}</code><button type="button" data-copy="${esc(c)}">Copy</button></div>`;
  const spark = sparkline(key);
  const picked = S.compare.includes(key);

  $("drawerBody").innerHTML = `
    ${at >= 0 && walk.length > 1 ? `<div class="d-walk"><button type="button" class="chip" id="prevTool"${at ? "" : " disabled"}>Previous</button><span>${at + 1} of ${walk.length}</span><button type="button" class="chip" id="nextTool"${at < walk.length - 1 ? "" : " disabled"}>Next</button></div>` : ""}
    <span class="d-cat" style="--c:${catCol(tool.cat)}"><i></i>${esc(catName(tool.cat))}</span>
    <h2 class="d-title" id="dTitle">${esc(tool.name)}</h2>
    <p class="d-desc">${esc(tool.desc) || "No description."}</p>
    <div class="d-stats hidden" id="dStats"></div>
    <div class="d-grid">
      <div><span>${tool.hn ? "Points" : "Stars"}</span><b>${fmtNum(tool.score)} ${tool.gained ? `<small class="${tool.gained > 0 ? "up" : "down"}">${gain(tool.gained)}</small>` : ""}</b></div>
      <div><span>Language</span><b>${esc(tool.lang || "–")}</b></div>
      <div><span>Rank in category</span><b>#${tool.rank ?? "–"}</b></div>
      <div><span>Previous collection</span><b>${esc(was)} <small class="${ch.cls}">${ch.txt}</small></b></div>
    </div>
    ${spark ? `<div class="d-sec"><h3>${tool.hn ? "Points" : "Stars"} over the last ${S.steps.length} collections</h3>${spark}</div>` : ""}
    <div class="acts">
      <button class="btn btn--ghost" id="cmpToggle" type="button" aria-pressed="${picked}">${picked ? "Remove from comparison" : "Add to comparison"}</button>
      <button class="btn btn--ghost" id="saveBtn" type="button" aria-pressed="${!!S.saved[key]}">${S.saved[key] ? "Saved" : "Save"}</button>
      <button class="btn btn--ghost" id="shareBtn" type="button">Copy link to this tool</button>
    </div>
${gh ? `<div class="d-sec"><h3>Get the code</h3>${cmd(`git clone --depth=1 https://github.com/${gh[1]}/${repo}.git`)}</div>` : ""}
    ${guesses.length ? `<div class="d-sec"><h3>Install, guessed from the name</h3>${guesses.map(cmd).join("")}
      <p class="note">The package may have another name. Check the project's page before you run one of these.</p></div>` : ""}
    ${gh && !HOSTED ? `<div class="d-sec">
      <h3>On this Mac</h3>
      <div class="acts">
        <button class="btn btn--ghost" id="cloneBtn" type="button">Clone to ~/tools/${esc(repo)}</button>
        <button class="btn btn--ghost" id="starBtn" type="button" disabled>Star</button>
        <button class="btn btn--ghost" id="watchBtn" type="button" disabled>Watch</button>
        <button class="btn btn--ghost" id="desktopBtn" type="button">Open in GitHub Desktop</button>
      </div>
      <div class="result hidden" id="result"></div>
      ${isWebview ? "" : `<p class="note">These work in the ToolRadar desktop app.</p>`}
    </div>` : ""}
    ${isWebUrl(tool.url) ? `<a class="btn d-open" id="dOpen" href="${esc(tool.url)}" target="_blank" rel="noopener noreferrer">Open ${gh ? "on GitHub" : "the page"}</a>` : ""}
    ${tool.talk && tool.talk !== tool.url ? `<a class="btn btn--ghost d-open" id="dTalk" href="${esc(tool.talk)}" target="_blank" rel="noopener noreferrer">Read the comments</a>` : ""}
  `;

  const body = $("drawerBody");
  body.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => copyCmd(b.dataset.copy)));
  $("prevTool")?.addEventListener("click", () => openDrawer(walk[at - 1], "prevTool"));
  $("nextTool")?.addEventListener("click", () => openDrawer(walk[at + 1], "nextTool"));
  $("dOpen")?.addEventListener("click", (e) => { if (window.pywebview) { e.preventDefault(); openUrl(tool.url); } });
  $("dTalk")?.addEventListener("click", (e) => { if (window.pywebview) { e.preventDefault(); openUrl(tool.talk); } });
  $("cmpToggle").addEventListener("click", (e) => {
    if (!toggleCompare(key)) return;
    const on = S.compare.includes(key);
    e.currentTarget.textContent = on ? "Remove from comparison" : "Add to comparison";
    e.currentTarget.setAttribute("aria-pressed", String(on));
  });
  $("saveBtn").addEventListener("click", (e) => {
    const on = toggleSaved(tool);
    e.currentTarget.textContent = on ? "Saved" : "Save";
    e.currentTarget.setAttribute("aria-pressed", String(on));
  });
  $("shareBtn").addEventListener("click", () => copyCmd(location.href, "Link copied"));

  if (gh && !HOSTED) {
    if (!isWebview) {
      body.querySelectorAll(".d-sec .acts button").forEach((b) => { b.disabled = true; });
    } else {
      $("desktopBtn").onclick = () => pywebview.api.open_in_github_desktop(tool.url);
      $("cloneBtn").onclick = () => runAction("cloneBtn", () => pywebview.api.clone_repo(tool.url).then((r) =>
        r.success ? { ok: true, msg: r.already ? `Already in ~/tools/${repo}` : `Cloned to ~/tools/${repo}` } : { ok: false, msg: r.error }));
      loadGhState(tool.url, repo);
      loadRepoInfo(tool.url);
    }
  }
  showDrawer(focusId);
}

function openCompare() {
  const tools = S.compare.map(findTool).filter(Boolean);
  if (tools.length < 2) return;
  if ($("drawer").classList.contains("hidden")) lastFocus = document.activeElement;
  const rows = [
    ["Category", (t) => esc(catName(t.cat))],
    ["Stars or points", (t) => `${fmtNum(t.score)} ${unit(t)}`],
    ["Since the one before", (t) => (t.gained ? gain(t.gained) : "–")],
    ["Rank in category", (t) => `#${t.rank ?? "–"}`],
    ["Change", (t) => { const c = changeText(t); return `<span class="${c.cls}">${c.txt || (t.was === "same" ? "same" : "–")}</span>`; }],
    ["Language", (t) => esc(t.lang || "–")],
    ["Source", (t) => esc(t.source || (t.hn ? "HackerNews" : "GitHub"))],
  ];
  $("drawerBody").innerHTML = `
    <h2 class="d-title" id="dTitle">Comparing ${tools.length} tools</h2>
    <div class="cmp" style="--n:${tools.length}">
      <div class="cmp__row cmp__head"><span></span>${tools.map((t) => `<b style="--c:${catCol(t.cat)}"><i></i>${esc(t.name)}</b>`).join("")}</div>
      ${rows.map(([label, f]) => `<div class="cmp__row"><span>${label}</span>${tools.map((t) => `<div>${f(t)}</div>`).join("")}</div>`).join("")}
      ${S.steps.length > 1 ? `<div class="cmp__row"><span>Over ${S.steps.length} collections</span>${tools.map((t) => `<div>${sparkline(t.key, 110, 36) || "–"}</div>`).join("")}</div>` : ""}
    </div>
    <div class="acts cmp__acts"><button class="btn btn--ghost" id="shareCmp" type="button">Copy link to this comparison</button></div>
    <p class="note">Stars are GitHub stars and points are Hacker News points, so the two are not directly comparable.</p>`;
  S.comparing = true;
  writeHash();
  $("shareCmp").addEventListener("click", () => copyCmd(location.href, "Link copied"));
  showDrawer();
}

// The page behind the open drawer is inert, so Tab stays inside the dialog
// and screen readers don't wander into it.
const BEHIND_DRAWER = ["shell", "tray", "empty", "skip"];
function showDrawer(focusId) {
  $("drawer").classList.remove("hidden");
  for (const id of BEHIND_DRAWER) $(id)?.setAttribute("inert", "");
  const wanted = focusId && $(focusId);
  (wanted && !wanted.disabled ? wanted : $("drawerClose")).focus();
  if (focusId) announce($("dTitle").textContent);
}

function closeDrawer() {
  for (const id of BEHIND_DRAWER) $(id)?.removeAttribute("inert");
  $("drawer").classList.add("hidden");
  S.openKey = null;
  S.comparing = false;
  writeHash();
  lastFocus?.focus?.();
}

async function runAction(btnId, action) {
  const btn = $(btnId), out = $("result");
  btn.disabled = true; out.className = "result hidden";
  try {
    const { ok, msg } = await action();
    out.className = `result ${ok ? "ok" : "err"}`;
    out.textContent = msg;
  } catch (e) {
    out.className = "result err"; out.textContent = e.message;
  } finally { btn.disabled = false; }
}

async function loadRepoInfo(url) {
  try {
    const info = await pywebview.api.get_repo_info(url);
    if (!info || info.error) return;
    const parts = [];
    if (info.forks != null) parts.push(`${fmtNum(info.forks)} forks`);
    if (info.license) parts.push(esc(info.license));
    if (info.open_issues) parts.push(`${info.open_issues} open issues`);
    if (isWebUrl(info.homepage)) parts.push(`<a href="${esc(info.homepage)}" target="_blank" rel="noopener noreferrer" style="color:inherit">${esc(info.homepage)}</a>`);
    const el = $("dStats");
    if (el && parts.length) { el.innerHTML = parts.map((x) => `<span>${x}</span>`).join(""); el.classList.remove("hidden"); }
  } catch (_) {}
}

async function loadGhState(url, repo) {
  try {
    const s = await pywebview.api.check_repo_state(url);
    const clone = $("cloneBtn");
    if (clone && s.cloned) {
      clone.textContent = `Update ~/tools/${repo}`;
      clone.onclick = () => runAction("cloneBtn", () => pywebview.api.update_repo(repo).then((r) =>
        r.success ? { ok: true, msg: r.output || "Already up to date" } : { ok: false, msg: r.error }));
    }
    const toggle = (id, on, labels, apiOn, apiOff, done) => {
      const b = $(id); if (!b) return;
      let state = on;
      b.textContent = state ? labels[1] : labels[0];
      b.disabled = !s.gh_available;
      if (!s.gh_available) b.title = "Run gh auth login in Terminal first";
      b.onclick = async () => {
        b.disabled = true;
        const r = state ? await apiOff(url) : await apiOn(url);
        b.disabled = false;
        if (r.success) { state = !state; b.textContent = state ? labels[1] : labels[0]; toast(state ? done[0] : done[1]); }
        else toast(r.error || "Run gh auth login in Terminal first");
      };
    };
    toggle("starBtn", s.starred, ["Star", "Starred"], pywebview.api.star_repo, pywebview.api.unstar_repo, ["Starred", "Star removed"]);
    toggle("watchBtn", s.watching, ["Watch", "Watching"], pywebview.api.watch_repo, pywebview.api.unwatch_repo, ["Watching", "Stopped watching"]);
  } catch (_) {}
}

// ── Shareable state in the address (#cat=ai&lang=Go&tool=…) ──
let applyingHash = false;
let ownBack = false;   // a step back that the page itself asked for
function writeHash() {
  const what = S.openKey ? findTool(S.openKey)?.name : S.cat ? catName(S.cat) : S.query;
  document.title = what ? `${what} · ToolRadar` : "ToolRadar";
  if (!S.steps.length || applyingHash || ownBack) return;
  const p = new URLSearchParams();
  if (S.cat) p.set("cat", S.cat);
  if (S.lang) p.set("lang", S.lang);
  if (S.query) p.set("q", S.query);
  if (S.hnOnly) p.set("from", "hn");
  if (S.step !== S.steps.length - 1) p.set("week", S.steps[S.step].key);
  if (!S.trails) p.set("trails", "off");
  if (S.cat && S.sort !== "rank") p.set("sort", S.sort);
  if (S.compare.length) p.set("compare", S.compare.join(" "));
  if (S.openKey) p.set("tool", S.openKey);
  if (S.comparing) p.set("show", "comparison");
  const h = p.toString();
  const next = location.pathname + location.search + (h ? "#" + h : "");
  if (next === location.pathname + location.search + location.hash) return;
  // Opening a category or a tool adds a step, so the Back button closes it
  // instead of leaving the page. Closing it in the page takes that step back.
  const before = new URLSearchParams(location.hash.slice(1));
  const added = ["tool", "show", "cat"].find((k) => p.has(k) && !before.has(k));
  const step = window.history.state?.opened;
  if (step && !p.has(step)) { ownBack = true; window.history.back(); return; }
  if (added) window.history.pushState({ opened: added }, "", next);
  else window.history.replaceState(window.history.state, "", next);
}

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const all = new Set(S.steps.flatMap((st) => [...st.tools.keys()]));
  const ids = new Set(S.steps.flatMap((st) => [...st.tools.values()].map((t) => t.cat)));
  const w = S.steps.findIndex((st) => st.key === p.get("week"));
  S.step = w >= 0 ? w : S.steps.length - 1;
  S.cat = ids.has(p.get("cat")) ? p.get("cat") : null;
  S.lang = p.get("lang") || null;
  S.query = p.get("q") || "";
  S.hnOnly = p.get("from") === "hn";
  $("search").value = S.query;
  S.trails = p.get("trails") !== "off";
  S.sort = Object.hasOwn(SORTS, p.get("sort") ?? "") ? p.get("sort") : "rank";
  S.compare = (p.get("compare") || "").split(" ").filter((k) => all.has(k)).slice(0, 3);
  const tool = p.get("tool");
  if (tool && all.has(tool)) setTimeout(() => openDrawer(tool), 0);
  else if (p.has("show") && S.compare.length > 1) setTimeout(openCompare, 0);
  else if (S.openKey) closeDrawer();
}

// ── Collect again (desktop only) ──────────────────────────────
async function refresh() {
  if (HOSTED) { toast("This page collects a new list every Monday and Thursday"); return; }
  const btns = [$("refreshBtn"), $("emptyFetchBtn")];
  btns.forEach((b) => { b.disabled = true; b.classList.add("loading"); });
  toast("Collecting… about four minutes", 600000);
  const done = async (msg) => {
    clearInterval(pollTimer);
    btns.forEach((b) => { b.disabled = false; b.classList.remove("loading"); });
    toast(msg);
    await loadData();
  };
  try {
    await fetch("/api/refresh");
    let tries = 0;
    pollTimer = setInterval(async () => {
      tries++;
      try {
        const st = await fetch("/api/status").then((r) => r.json());
        if (!st.running) await done(st.last_error ? `${st.last_error}. Showing the last list.` : "New list collected");
      } catch (_) {}
      if (tries > 125) await done("Timed out; showing the last list");
    }, 5000);
  } catch (e) {
    await done("Could not start: " + e.message);
  }
}

// ── Events ────────────────────────────────────────────────────
const TAP_REACH = 24;  // pixels
function nearestDot(x, y) {
  let best = null, reach = TAP_REACH;
  for (const g of $("radarDots").children) {
    const b = g.querySelector(".dot").getBoundingClientRect();
    const d = Math.hypot(b.left + b.width / 2 - x, b.top + b.height / 2 - y);
    if (d < reach) { reach = d; best = g.dataset.key; }
  }
  return best;
}
const radar = $("radar");
radar.addEventListener("click", (e) => {
  const g = e.target.closest("g.pt");
  if (g) { S.focus = g.dataset.key; openDrawer(g.dataset.key); return; }
  // In an open category a tap beside a dot means the nearest one: on a phone a
  // dot is four pixels wide.
  const near = S.cat && nearestDot(e.clientX, e.clientY);
  if (near) { S.focus = near; openDrawer(near); return; }
  const el = e.target.closest("[data-cat]");
  if (el && !S.cat) setCat(el.dataset.cat);
});
radar.addEventListener("mousemove", (e) => {
  const g = e.target.closest("g.pt");
  if (g) showTip(g.dataset.key); else hideTip();
});
radar.addEventListener("mouseleave", hideTip);
radar.addEventListener("keydown", (e) => {
  const map = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
  if (map[e.key]) { e.preventDefault(); keyMove(map[e.key]); return; }
  if ((e.key === "Enter" || e.key === " ") && S.focus) { e.preventDefault(); openDrawer(S.focus); return; }
  if (e.key === "Escape" && S.cat) { e.preventDefault(); setCat(S.cat); radar.focus(); }
});
radar.addEventListener("blur", hideTip);

$("backBtn").addEventListener("click", () => setCat(S.cat));
$("legend").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-cat]");
  if (b) setCat(b.dataset.cat);
});
$("langs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-lang]");
  if (!b) return;
  S.lang = S.lang === b.dataset.lang ? null : b.dataset.lang;
  render();
});
$("panel").addEventListener("click", (e) => {
  if (e.target.id === "more" || e.target.id === "moreNew") {
    const id = e.target.id;
    if (id === "more") S.showAll = !S.showAll; else S.showAllNew = !S.showAllNew;
    renderPanel();
    $(id)?.focus();   // the list was redrawn; keep keyboard focus on the toggle
    return;
  }
  if (e.target.id === "csv") { downloadCsv(); return; }
  const b = e.target.closest("button[data-key]");
  if (b) openDrawer(b.dataset.key);
});
$("panel").addEventListener("change", (e) => {
  if (e.target.id !== "sort") return;
  S.sort = e.target.value;
  renderPanel();
  writeHash();
  $("sort").focus();
});
$("panel").addEventListener("mouseover", (e) => {
  const b = e.target.closest("button[data-key]");
  if (b) showTip(b.dataset.key);
});
$("panel").addEventListener("mouseleave", hideTip);
$("panel").addEventListener("focusin", (e) => {
  const b = e.target.closest("button[data-key]");
  if (b) showTip(b.dataset.key);
});
$("panel").addEventListener("focusout", hideTip);
$("meta").addEventListener("click", (e) => { if (e.target.id === "toLatest") setStep(S.steps.length - 1); });

$("search").addEventListener("input", (e) => {
  S.query = e.target.value.trim();
  if (S.query) S.cat = null;
  S.showAll = false;
  render();
});
$("weekRange").addEventListener("input", (e) => { stopPlay(); setStep(Number(e.target.value)); });
$("savedBtn").addEventListener("click", () => {
  S.savedOnly = !S.savedOnly;
  if (S.savedOnly) S.cat = null;
  S.showAll = false;
  render();
});
$("hnBtn").addEventListener("click", () => { S.hnOnly = !S.hnOnly; S.showAll = false; render(); });
$("trailBtn").addEventListener("click", () => { S.trails = !S.trails; render(); });

function stopPlay() {
  clearInterval(playTimer); playTimer = null;
  $("playBtn").textContent = "Play";
  $("playBtn").setAttribute("aria-pressed", "false");
}
$("playBtn").addEventListener("click", () => {
  if (playTimer) { stopPlay(); return; }
  $("playBtn").textContent = "Pause";
  $("playBtn").setAttribute("aria-pressed", "true");
  if (S.step === S.steps.length - 1) setStep(0);
  playTimer = setInterval(() => {
    if (S.step >= S.steps.length - 1) { stopPlay(); return; }
    setStep(S.step + 1);
  }, REDUCED ? 2000 : 1300);
});

$("trayItems").addEventListener("click", (e) => {
  const b = e.target.closest("[data-remove]");
  if (!b) return;
  toggleCompare(b.dataset.remove);
  ($("trayItems").querySelector("button") || $("search")).focus();
});
$("compareBtn").addEventListener("click", openCompare);
$("trayClear").addEventListener("click", () => { S.compare = []; renderTray(); renderRadar(); writeHash(); });

$("refreshBtn").addEventListener("click", refresh);
$("emptyFetchBtn").addEventListener("click", refresh);
$("retryBtn").addEventListener("click", loadData);
$("skip").addEventListener("click", (e) => { e.preventDefault(); $("search").focus(); });
$("drawerClose").addEventListener("click", closeDrawer);
$("drawerScrim").addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("drawer").classList.contains("hidden")) { closeDrawer(); return; }
  // "/" jumps to the search box, as on GitHub, unless you are typing somewhere.
  const typing = e.target.closest?.("input, textarea, select, [contenteditable='true']");
  if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && $("drawer").classList.contains("hidden")) {
    e.preventDefault();
    $("search").focus();
    $("search").select();
  }
});
$("search").addEventListener("keydown", (e) => {
  // Escape in a filled search box clears it; a second Escape leaves the box.
  if (e.key !== "Escape") return;
  if (e.target.value) {
    e.preventDefault();
    e.target.value = "";
    S.query = "";
    render();
  } else e.target.blur();
});
window.addEventListener("hashchange", () => {
  if (!S.steps.length) return;
  if (ownBack) { ownBack = false; writeHash(); return; }
  const now = new URLSearchParams(location.hash.slice(1));
  const closing = (S.openKey && !now.has("tool")) || (S.comparing && !now.has("show"));
  if (closing) { closeDrawer(); return; }
  applyingHash = true;
  readHash();
  applyingHash = false;
  render();
});

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (S.steps.length) renderRadar(); }, 150);
});

detectWebview();
loadData();

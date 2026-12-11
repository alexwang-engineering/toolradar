"use strict";

// ToolRadar front end: a radar of every collected tool, a list for the
// chosen category, and a detail drawer. The same file runs in the desktop
// app (local server + pywebview) and on the hosted GitHub Pages copy.

// ── Mode ──────────────────────────────────────────────────────
// The hosted page has no server behind it: it reads the results file the
// weekly workflow publishes next to it and cannot start a collection itself.
// `?hosted` forces the same mode for local testing.
const HOSTED = location.hostname.endsWith(".github.io")
  || new URLSearchParams(location.search).has("hosted");
const TOOLS_URL = HOSTED ? "tools.json" : "/api/tools";
if (HOSTED) document.body.classList.add("hosted");

// ── State ─────────────────────────────────────────────────────
let data = null;
let selected = null;      // category id, or null for the overview
let query = "";
let showAll = false;
let isWebview = false;
let pollTimer = null;
let lastFocus = null;

// Colours chosen for contrast on the dark background, one per category.
const COLOURS = {
  learn: "#7bd389", ai: "#f2b84b", dev: "#6cc6e8", mobile: "#e889b5",
  devops: "#a99cf0", design: "#f08a5d", security: "#8fd3c7", data: "#d8d36a",
};
const colourOf = (cat) => COLOURS[cat.id] || cat.color || "#9fb4ba";

// ── Helpers ───────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtNum = (n) =>
  n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n);
const unit = (t) => (t.source === "HackerNews" ? "points" : "stars");
const isWebUrl = (u) => typeof u === "string" && /^https?:\/\//.test(u);

let toastTimer;
function toast(msg, ms = 3000) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

function changeText(rc) {
  if (rc == null) return { txt: "new", cls: "new" };
  if (rc > 0) return { txt: `up ${rc}`, cls: "up" };
  if (rc < 0) return { txt: `down ${-rc}`, cls: "down" };
  return { txt: "", cls: "" };
}

function openUrl(url) {
  if (!isWebUrl(url)) return;
  if (window.pywebview) window.pywebview.api.open_tool_url(url, "");
  else window.open(url, "_blank", "noopener,noreferrer");
}

async function copyCmd(text) {
  try {
    if (window.pywebview) await pywebview.api.copy_to_clipboard(text);
    else await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch (_) {
    toast("Select the text and copy it by hand");
  }
}

function detectInstallCmds(tags, repo, url) {
  const t = (tags || []).map((s) => s.toLowerCase());
  const pkg = repo.replace(/[_\s]+/g, "-").toLowerCase();
  if (t.some((s) => ["python", "python3", "jupyter", "ipynb"].includes(s)))
    return [`pip install ${pkg}`, `pipx install ${pkg}`];
  if (t.some((s) => ["javascript", "typescript", "node.js", "nodejs", "npm"].includes(s)))
    return [`npm install -g ${pkg}`, `npx ${pkg}`];
  if (t.includes("rust")) return [`cargo install ${pkg}`];
  if (t.includes("go")) {
    const m = url.match(/github\.com\/([^/?#]+\/[^/?#]+)/);
    if (m) return [`go install github.com/${m[1]}@latest`];
  }
  if (t.some((s) => ["ruby", "gem"].includes(s))) return [`gem install ${pkg}`];
  return [`git clone --depth=1 ${url}`];
}

function detectWebview() {
  const check = () => {
    try { pywebview.api.is_app().then((v) => { isWebview = !!v; }); } catch (_) {}
  };
  if (window.pywebview) check();
  else window.addEventListener("pywebviewready", check, { once: true });
}

// ── Data ──────────────────────────────────────────────────────
async function loadData() {
  try {
    const r = await fetch(TOOLS_URL, { cache: "no-cache" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    data = await r.json();
  } catch (e) {
    data = null;
    $("emptyText").textContent = HOSTED
      ? "The list could not be loaded. Try again in a minute."
      : `The list could not be loaded (${e.message}). Collect it now.`;
  }
  if (!data?.categories?.length) { $("empty").classList.remove("hidden"); return; }
  $("empty").classList.add("hidden");
  data.categories.forEach((c) => c.tools.forEach((t) => { t._cat = c; }));
  render();
}

function allTools() {
  return data.categories.flatMap((c) => c.tools);
}

function matches(t) {
  if (!query) return true;
  const q = query.toLowerCase();
  return [t.name, t.description, ...(t.tags || [])].some((s) => (s || "").toLowerCase().includes(q));
}

// ── Render ────────────────────────────────────────────────────
function render() {
  renderMeta();
  renderRadar();
  renderLegend();
  renderPanel();
}

function renderMeta() {
  const el = $("meta");
  const total = data.total_tools ?? allTools().length;
  if (!data.last_updated) { el.textContent = `${total} developer tools.`; return; }
  const when = new Date(data.last_updated);
  const days = Math.floor((Date.now() - when) / 86400000);
  const date = when.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const ago = days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
  el.classList.toggle("stale", days >= 8);
  el.innerHTML = `${total} developer tools, collected on ${esc(date)} (${ago}).`
    + (days >= 8 ? ` <b>This list is older than a week.</b>` : "")
    + (HOSTED ? " A new list is collected every Monday." : "");
}

// Radar geometry, in the SVG's own units (viewBox 800 × 720).
const CX = 400, CY = 360, R = 290, INNER = 0.12;

function sectorAngles(i, n) {
  const a0 = (i / n) * 2 * Math.PI - Math.PI / 2;
  const a1 = ((i + 1) / n) * 2 * Math.PI - Math.PI / 2;
  return [a0, a1];
}
const px = (a, r) => [CX + r * Math.cos(a), CY + r * Math.sin(a)];

function renderRadar() {
  const cats = data.categories;
  const n = cats.length;
  const scores = allTools().map((t) => Math.max(1, t.score || 1));
  const lo = Math.log10(Math.min(...scores));
  const hi = Math.log10(Math.max(...scores));
  const span = hi - lo || 1;
  const narrow = window.innerWidth < 600;

  let grid = "";
  [0.25, 0.5, 0.75, 1].forEach((k) => { grid += `<circle class="grid" cx="${CX}" cy="${CY}" r="${R * k}"/>`; });

  let dots = "", labels = "";
  cats.forEach((c, i) => {
    const [a0, a1] = sectorAngles(i, n);
    const col = colourOf(c);
    const [x0, y0] = px(a0, R), [x1, y1] = px(a1, R);
    const on = selected === c.id;
    grid += `<line class="grid" x1="${CX}" y1="${CY}" x2="${x0}" y2="${y0}"/>`;
    grid += `<path class="sector${on ? " on" : ""}" style="--c:${col}" data-cat="${esc(c.id)}" d="M${CX},${CY} L${x0},${y0} A${R},${R} 0 0 1 ${x1},${y1} Z"><title>${esc(c.name)}</title></path>`;

    const am = (a0 + a1) / 2;
    const [lx, ly] = px(am, R + 26);
    const anchor = Math.cos(am) > 0.2 ? "start" : Math.cos(am) < -0.2 ? "end" : "middle";
    const name = narrow ? c.name.split(" & ")[0] : c.name;
    labels += `<text class="lbl${on ? " on" : ""}" data-cat="${esc(c.id)}" x="${lx}" y="${ly}" text-anchor="${anchor}" dominant-baseline="middle"><title>${esc(c.name)}</title>${esc(name)}</text>`;

    c.tools.forEach((t, j) => {
      const rr = R * (INNER + (1 - INNER) * (Math.log10(Math.max(1, t.score || 1)) - lo) / span);
      // Spread tools across the sector with the golden ratio so neighbours do not stack.
      const a = a0 + (a1 - a0) * (0.1 + 0.8 * ((j * 0.6180339887) % 1));
      const [x, y] = px(a, rr);
      const hit = matches(t);
      if (t.rank_change > 0)
        dots += `<circle class="halo" cx="${x}" cy="${y}" r="${6 + Math.min(t.rank_change, 10)}" stroke="${col}"/>`;
      dots += `<circle class="dot${hit && query ? " match" : ""}" cx="${x}" cy="${y}" r="4" fill="${col}" data-cat="${esc(c.id)}" data-i="${j}" opacity="${!selected || on ? 1 : 0.55}"/>`;
    });
  });

  $("radarGrid").innerHTML = grid;
  $("radarDots").innerHTML = dots;
  $("radarLabels").innerHTML = labels;
  $("radar").classList.toggle("dim", !!query);
}

function renderLegend() {
  $("legend").innerHTML = data.categories.map((c) =>
    `<button type="button" style="--c:${colourOf(c)}" data-cat="${esc(c.id)}" aria-pressed="${selected === c.id}"><i></i>${esc(c.name)}</button>`
  ).join("");
}

function row(t, i) {
  const ch = changeText(t.rank_change);
  return `<li><button type="button" data-cat="${esc(t._cat.id)}" data-i="${t._cat.tools.indexOf(t)}">
    <span class="n">${i + 1}</span>
    <span><b>${esc(t.name)}</b><small>${esc(t.description || t._cat.name)}</small></span>
    <span class="s">${fmtNum(t.score)}<em class="${ch.cls}">${ch.txt}</em></span>
  </button></li>`;
}

function renderPanel() {
  const p = $("panel");
  if (query) {
    const hits = allTools().filter(matches).sort((a, b) => b.score - a.score);
    p.innerHTML = `<h2>${hits.length} ${hits.length === 1 ? "match" : "matches"}</h2>
      <p class="sub">for “${esc(query)}”, across every category</p>`
      + (hits.length ? `<ul class="list">${hits.slice(0, 40).map(row).join("")}</ul>`
                     : `<p class="sub">Try a shorter word, or a language such as python.</p>`);
    return;
  }
  if (selected) {
    const c = data.categories.find((x) => x.id === selected);
    const list = showAll ? c.tools : c.tools.slice(0, 10);
    p.innerHTML = `<h2>${esc(c.name)}</h2>
      <p class="sub">${c.tool_count ?? c.tools.length} tools, ranked by stars and points</p>
      <ul class="list">${list.map(row).join("")}</ul>`
      + (c.tools.length > 10 ? `<button class="more" type="button" id="more">${showAll ? "Show the top 10" : `Show all ${c.tools.length}`}</button>` : "");
    return;
  }
  // Overview: pick of the day and this week's climbers.
  const s = data.suggestion_of_the_day;
  const climbers = allTools().filter((t) => t.rank_change > 0)
    .sort((a, b) => b.rank_change - a.rank_change).slice(0, 8);
  p.innerHTML = (s ? `<div class="pick">
      <small>Pick of the day</small>
      <b>${esc(s.name)}</b>
      <p>${esc(s.description || "")}</p>
      <div class="row">${isWebUrl(s.url) ? `<a class="btn" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" id="pickOpen">Open</a>` : ""}<span class="sub">${esc(s.category || "")}${s.score ? `, ${fmtNum(s.score)} ${unit(s)}` : ""}</span></div>
    </div>` : "")
    + `<h3>Climbing this week</h3>`
    + (climbers.length ? `<ul class="list">${climbers.map((t, i) => row(t, i)).join("")}</ul>`
                       : `<p class="sub">Nothing changed rank since the last collection.</p>`);
}

// ── Selection ─────────────────────────────────────────────────
function selectCat(id) {
  selected = selected === id ? null : id;
  showAll = false;
  if (query) { query = ""; $("search").value = ""; }
  render();
}

function toolFrom(el) {
  const c = data.categories.find((x) => x.id === el.dataset.cat);
  return c?.tools[Number(el.dataset.i)];
}

// ── Detail drawer ─────────────────────────────────────────────
function openDrawer(tool) {
  lastFocus = document.activeElement;
  const cat = tool._cat;
  const rc = tool.rank_change;
  const was = rc == null ? "new this week" : `#${tool.rank + rc}`;
  const ch = changeText(rc);
  const gh = (tool.url || "").match(/^https?:\/\/github\.com\/([^/?#]+)\/([^/?#]+?)(?:\.git)?\/?$/);
  const repo = gh ? gh[2] : null;

  const cmds = repo ? detectInstallCmds(tool.tags, repo, tool.url) : [];
  const desktop = gh ? `<div class="d-sec">
      <h3>On this Mac</h3>
      <div class="acts">
        <button class="btn btn--ghost" id="cloneBtn" type="button">Clone to ~/tools/${esc(repo)}</button>
        <button class="btn btn--ghost" id="starBtn" type="button" disabled>Star</button>
        <button class="btn btn--ghost" id="watchBtn" type="button" disabled>Watch</button>
        <button class="btn btn--ghost" id="desktopBtn" type="button">Open in GitHub Desktop</button>
      </div>
      <div class="result hidden" id="result"></div>
      ${isWebview ? "" : `<p class="note">These work in the ToolRadar desktop app.</p>`}
    </div>` : "";

  $("drawerBody").innerHTML = `
    <span class="d-cat" style="--c:${colourOf(cat)}"><i></i>${esc(cat.name)}</span>
    <h2 class="d-title" id="dTitle">${esc(tool.name)}</h2>
    <p class="d-desc">${esc(tool.description) || "No description."}</p>
    <div class="d-stats hidden" id="dStats"></div>
    <div class="d-grid">
      <div><span>${tool.source === "HackerNews" ? "Points" : "Stars"}</span><b>${fmtNum(tool.score)}</b></div>
      <div><span>Source</span><b>${esc(tool.source === "GitHub Trending" ? "GitHub Trending" : tool.source)}</b></div>
      <div><span>Rank in category</span><b>#${tool.rank}</b></div>
      <div><span>Last week</span><b>${esc(was)} <small class="${ch.cls}">${ch.txt}</small></b></div>
    </div>
    ${(tool.tags || []).length ? `<div class="tags">${tool.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
    ${cmds.length ? `<div class="d-sec"><h3>Install</h3>${cmds.map((c) => `<div class="cmd"><code>${esc(c)}</code><button type="button" data-copy="${esc(c)}">Copy</button></div>`).join("")}</div>` : ""}
    ${desktop}
    ${isWebUrl(tool.url) ? `<a class="btn d-open" id="dOpen" href="${esc(tool.url)}" target="_blank" rel="noopener noreferrer">Open ${gh ? "on GitHub" : "the page"}</a>` : ""}
  `;

  $("drawerBody").querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => copyCmd(b.dataset.copy)));
  $("dOpen")?.addEventListener("click", (e) => { if (window.pywebview) { e.preventDefault(); openUrl(tool.url); } });

  if (gh) {
    if (!isWebview) {
      $("drawerBody").querySelectorAll(".acts button").forEach((b) => { b.disabled = true; });
    } else {
      $("desktopBtn").onclick = () => pywebview.api.open_in_github_desktop(tool.url);
      $("cloneBtn").onclick = () => runAction("cloneBtn", () => pywebview.api.clone_repo(tool.url).then((r) =>
        r.success ? { ok: true, msg: r.already ? `Already in ~/tools/${repo}` : `Cloned to ~/tools/${repo}` } : { ok: false, msg: r.error }));
      loadGhState(tool.url, repo);
      loadRepoInfo(tool.url);
    }
  }

  $("drawer").classList.remove("hidden");
  $("drawerClose").focus();
}

function closeDrawer() {
  $("drawer").classList.add("hidden");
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
    if (info.language) parts.push(esc(info.language));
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

// ── Collect again (desktop only) ──────────────────────────────
async function refresh() {
  if (HOSTED) { toast("This page collects a new list every Monday"); return; }
  const btns = [$("refreshBtn"), $("emptyFetchBtn")];
  btns.forEach((b) => { b.disabled = true; b.classList.add("loading"); });
  toast("Collecting… about a minute", 60000);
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
        if (!st.running) await done(st.last_error ? "Collection failed; showing the last list" : "New list collected");
      } catch (_) {}
      if (tries > 48) await done("Timed out; showing the last list");
    }, 5000);
  } catch (e) {
    await done("Could not start: " + e.message);
  }
}

// ── Events ────────────────────────────────────────────────────
const tip = $("tip");
$("radar").addEventListener("click", (e) => {
  const el = e.target.closest("[data-cat]");
  if (!el) return;
  if (el.classList.contains("dot")) openDrawer(toolFrom(el));
  else selectCat(el.dataset.cat);
});
$("radar").addEventListener("mousemove", (e) => {
  const el = e.target.closest(".dot");
  if (!el) { tip.classList.remove("show"); return; }
  const t = toolFrom(el);
  const wrap = $("radar").parentElement.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  tip.innerHTML = `<b>${esc(t.name)}</b><span>${fmtNum(t.score)} ${unit(t)}</span>`;
  tip.style.left = `${box.left + box.width / 2 - wrap.left}px`;
  tip.style.top = `${box.top - wrap.top}px`;
  tip.classList.add("show");
});
$("radar").addEventListener("mouseleave", () => tip.classList.remove("show"));

$("legend").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-cat]");
  if (b) selectCat(b.dataset.cat);
});
$("panel").addEventListener("click", (e) => {
  if (e.target.id === "more") { showAll = !showAll; renderPanel(); return; }
  const b = e.target.closest("button[data-cat]");
  if (b) openDrawer(toolFrom(b));
});
$("search").addEventListener("input", (e) => {
  query = e.target.value.trim();
  if (query) selected = null;
  renderRadar(); renderLegend(); renderPanel();
});
$("refreshBtn").addEventListener("click", refresh);
$("emptyFetchBtn").addEventListener("click", refresh);
$("drawerClose").addEventListener("click", closeDrawer);
$("drawerScrim").addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("drawer").classList.contains("hidden")) closeDrawer();
});

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (data) renderRadar(); }, 150);
});

detectWebview();
loadData();

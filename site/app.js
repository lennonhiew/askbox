import * as api from "./api.js";
import { t, lang, setLang, errText, ago } from "./i18n.js";
import { answerCard, inviteCard } from "./card.js";
import { icon } from "./icons.js";

// --- tiny html helper: interpolations are escaped unless they came from html`` ----------------
const R = Symbol("raw");
const raw = (s) => ({ [R]: String(s) });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const val = (v) => (v == null || v === false ? "" : Array.isArray(v) ? v.map(val).join("") : v[R] !== undefined ? v[R] : esc(v));
const html = (s, ...v) => raw(s.reduce((o, x, i) => o + x + (i < v.length ? val(v[i]) : ""), ""));
const I = (n, s) => raw(icon(n, s));

const $ = (sel, root = document) => root.querySelector(sel);
const app = $("#app");
const COLORS = ["#d9452b", "#1f6feb", "#2f7d4f", "#c98a1b", "#c2406b", "#1c1b19"];
const DEFAULT_COLOR = COLORS[0];
const BASE_TITLE = document.title;

// --- actions: [data-act] clicks go to the open sheet's handlers, then the view's, then global ---
let ACT = {}, SHEET_ACT = {};
const GLOBAL = {
  lang: () => { setLang(lang === "zh" ? "en" : "zh"); paintTop(); route(); },
  close: () => closeSheet(),
};
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const name = el.dataset.act;
  const fn = (el.closest("#sheet") ? SHEET_ACT[name] : ACT[name]) || GLOBAL[name];
  if (fn) { e.preventDefault(); fn(el, e); }
});

function mount(h, acts = {}) { app.innerHTML = h[R]; ACT = acts; window.scrollTo(0, 0); }

function accent(color = DEFAULT_COLOR) {
  const n = parseInt(color.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  document.documentElement.style.setProperty("--accent", color);
  document.documentElement.style.setProperty("--on-accent", lum > 0.62 ? "#1c1b19" : "#fff");
}

function paintTop() {
  $("#top").innerHTML = html`
    <a class="brand" href="#/"><span class="mark">${I("inbox", 18)}</span>${t("brand")}<small>${t("tagline")}</small></a>
    <button class="lang" data-act="lang">${t("lang")}</button>`[R];
}

// --- toast, sheets, confirm ---------------------------------------------------------------------
let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), 2600);
}

function openSheet(h, acts = {}) {
  const s = $("#sheet");
  s.innerHTML = html`<div class="scrim" data-act="close"></div><div class="panel" role="dialog" aria-modal="true">${h}</div>`[R];
  SHEET_ACT = acts;
  s.classList.add("on");
  document.body.classList.add("locked");
}
function closeSheet() {
  const s = $("#sheet");
  s.classList.remove("on");
  s.innerHTML = "";
  SHEET_ACT = {};
  document.body.classList.remove("locked");
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });

function ask(msg, okLabel, danger = true) {
  return new Promise((done) => {
    openSheet(html`<p class="confirm">${msg}</p>
      <div class="row end"><button class="btn ghost" data-act="no">${t("cancel")}</button>
      <button class="btn ${danger ? "danger" : "primary"}" data-act="yes">${okLabel}</button></div>`,
      { yes: () => { closeSheet(); done(true); }, no: () => { closeSheet(); done(false); }, close: () => { closeSheet(); done(false); } });
  });
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove();
  }
  toast(t("copied"));
}

async function shareUrl(url, title) {
  if (navigator.share) { try { await navigator.share({ url, title }); return; } catch (e) { if (e.name === "AbortError") return; } }
  copy(url);
}

function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; if (label) btn.textContent = label; }
  else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
}

const avatar = (box, size = "") => html`<span class="avatar ${size}" style="--c:${box.color}">${[...(box.name || "?")][0].toUpperCase()}</span>`;

// --- image sheet -----------------------------------------------------------------------------
async function showImage(canvasPromise, filename) {
  openSheet(html`<h3>${t("imgTitle")}</h3><div class="imgwrap"><div class="spin"></div></div>`);
  const canvas = await canvasPromise;
  const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
  const url = URL.createObjectURL(blob);
  const file = new File([blob], filename, { type: "image/png" });
  const canShare = navigator.canShare?.({ files: [file] });
  openSheet(html`<h3>${t("imgTitle")}</h3>
    <p class="muted small">${t("imgHint")}</p>
    <div class="imgwrap"><img src="${url}" alt=""></div>
    <p class="muted small center">${t("longPress")}</p>
    <div class="row stretch">
      ${canShare ? html`<button class="btn primary" data-act="share">${I("share")}${t("shareImg")}</button>` : ""}
      <a class="btn ${canShare ? "ghost" : "primary"}" href="${url}" download="${filename}">${I("download")}${t("downloadImg")}</a>
    </div>`, {
    share: async () => { try { await navigator.share({ files: [file] }); } catch {} },
    close: () => { URL.revokeObjectURL(url); closeSheet(); },
  });
}

// --- router ------------------------------------------------------------------------------------
let stop = () => {};
function route() {
  stop(); stop = () => {};
  closeSheet();
  document.title = BASE_TITLE;
  const [path, qs] = (location.hash.slice(1) || "/").split("?");
  const params = new URLSearchParams(qs || "");
  let m;
  if ((m = path.match(/^\/@([a-z0-9_]{3,20})\/([0-9a-f-]{36})$/i))) return viewOne(m[1].toLowerCase(), m[2]);
  if ((m = path.match(/^\/@([a-z0-9_]{3,20})\/?$/i))) return viewAsk(m[1].toLowerCase());
  if ((m = path.match(/^\/inbox\/([a-z0-9_]{3,20})$/i))) return viewInbox(m[1].toLowerCase(), params.get("k"));
  return viewHome();
}
window.addEventListener("hashchange", route);

function loading() { mount(html`<div class="loading"><div class="spin"></div></div>`); }
function failed(e, retry) {
  mount(html`<div class="empty big"><p>${errText(e)}</p><button class="btn ghost" data-act="retry">${t("retry")}</button></div>`, { retry });
}

// ============================================ HOME ============================================
function viewHome() {
  accent();
  const mine = Object.keys(api.keys.all());
  let color = DEFAULT_COLOR;
  mount(html`
    <section class="hero">
      <h1>${t("heroTitle")}</h1>
      <p>${t("heroSub")}</p>
    </section>
    ${mine.length ? html`<section class="card">
      <h2>${t("myBoxes")}</h2>
      <ul class="boxes">${mine.map((h) => html`<li><a href="#/inbox/${h}" data-h="${h}">
        <span class="avatar" style="--c:#8b867b">${h[0].toUpperCase()}</span>
        <span class="grow"><b class="bn">@${h}</b><small class="muted bc">${t("loading")}</small></span>${I("arrow", 18)}</a></li>`)}</ul>
    </section>` : ""}
    <section class="card">
      <h2>${t("createTitle")}</h2>
      <form id="create" autocomplete="off">
        <label>${t("name")}<input name="name" maxlength="40" placeholder="${t("namePh")}" required></label>
        <label>${t("handle")}
          <span class="prefix"><span>/@</span><input name="handle" maxlength="20" placeholder="yourname" required
            autocapitalize="off" spellcheck="false" inputmode="latin"></span>
          <small class="hint" id="hstate">${t("handleHint")}</small></label>
        <label>${t("prompt")}<input name="prompt" maxlength="120" placeholder="${t("promptPh")}"></label>
        <div class="field"><span>${t("color")}</span><div class="swatches">${COLORS.map((c, i) =>
          html`<button type="button" class="sw ${i ? "" : "on"}" style="--c:${c}" data-act="color" data-c="${c}" aria-label="${c}"></button>`)}</div></div>
        <button class="btn primary wide" type="submit">${t("create")}</button>
      </form>
    </section>
    <details class="card quiet">
      <summary>${t("haveLink")}</summary>
      <div class="row"><input id="ownerlink" placeholder="${t("pasteOwner")}"><button class="btn ghost" data-act="openlink">${t("open")}</button></div>
    </details>`, {
    color: (el) => {
      color = el.dataset.c;
      document.querySelectorAll(".sw").forEach((s) => s.classList.toggle("on", s === el));
      accent(color);
    },
    openlink: () => {
      const v = $("#ownerlink").value.trim();
      const m = v.match(/#\/inbox\/([a-z0-9_]{3,20})\?k=([a-z0-9]{24,})/i);
      if (!m) return toast(t("badOwnerLink"));
      location.hash = `#/inbox/${m[1].toLowerCase()}?k=${m[2]}`;
    },
  });

  // fill in names and new counts for boxes owned on this device
  for (const h of mine) {
    api.inbox(h).then((d) => {
      const a = app.querySelector(`a[data-h="${h}"]`);
      if (!a || !d) return;
      const n = d.items.filter((q) => q.status === "new").length;
      a.querySelector(".avatar").outerHTML = avatar(d.box)[R];
      a.querySelector(".bn").textContent = d.box.name;
      const bc = a.querySelector(".bc");
      bc.textContent = `@${h} · ${n ? t("newCount", { n }) : t("noNew")}`;
      bc.classList.toggle("hot", n > 0);
    }).catch(() => {
      const bc = app.querySelector(`a[data-h="${h}"] .bc`);
      if (bc) bc.textContent = t("keyWrong");
    });
  }

  const form = $("#create");
  const hIn = form.handle, hState = $("#hstate");
  let checkTimer;
  hIn.addEventListener("input", () => {
    const clean = hIn.value.toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (clean !== hIn.value) hIn.value = clean;
    clearTimeout(checkTimer);
    hState.className = "hint";
    hState.textContent = t("handleHint");
    if (clean.length < 3) return;
    checkTimer = setTimeout(async () => {
      try {
        const tk = await api.taken(clean);
        if (hIn.value !== clean) return;
        hState.textContent = tk ? t("handleTaken") : t("handleFree");
        hState.className = "hint " + (tk ? "bad" : "good");
      } catch {}
    }, 350);
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector("[type=submit]");
    const h = hIn.value, key = api.newKey();
    busy(btn, true, t("creating"));
    try {
      await api.create(h, form.name.value.trim(), form.prompt.value.trim() || t("promptDefault"), color, key);
      api.keys.set(h, key);
      saveKeyFirst(h, key, () => { location.hash = `#/inbox/${h}`; });
    } catch (err) { toast(errText(err)); }
    busy(btn, false);
  });
}

function saveKeyFirst(h, key, then) {
  const link = api.links.owner(h, key);
  openSheet(html`<h3>${t("saveFirstTitle")}</h3>
    <p class="muted">${t("saveFirstSub")}</p>
    <div class="keybox"><code>${link}</code></div>
    <div class="row stretch"><button class="btn ghost" data-act="cp">${I("copy")}${t("copyOwner")}</button>
    <button class="btn primary" data-act="ok">${t("saveFirstOk")}</button></div>`, {
    cp: () => copy(link),
    ok: () => { closeSheet(); then?.(); },
    close: () => { closeSheet(); then?.(); },
  });
}

// ============================================ ASK =============================================
const answerItem = (box, q, liked, owner) => html`
  <article class="qa" id="q-${q.id}">
    ${q.pinned ? html`<span class="tag">${I("pin", 14)}${t("pin")}</span>` : ""}
    <p class="q">${q.body}</p>
    <div class="a"><b style="color:var(--accent)">${box.name}</b><p>${q.answer}</p></div>
    <footer>
      <span class="muted small">${ago(q.answered_at || q.at)}</span>
      <span class="grow"></span>
      <button class="chip like ${liked ? "on" : ""}" data-act="like" data-id="${q.id}" aria-pressed="${liked}">${I("heart", 16)}<span>${q.likes || ""}</span></button>
      <button class="chip" data-act="permalink" data-id="${q.id}" aria-label="${t("copyLink")}">${I("link", 16)}</button>
      <button class="chip" data-act="img" data-id="${q.id}" aria-label="${t("image")}">${I("image", 16)}</button>
    </footer>
  </article>`;

async function viewAsk(h) {
  loading();
  let box;
  try { box = await api.box(h); } catch (e) { return failed(e, () => viewAsk(h)); }
  if (!box) {
    accent();
    return mount(html`<div class="empty big"><p>${t("noBox")}</p><a class="btn primary" href="#/">${t("makeOwn")}</a></div>`);
  }
  accent(box.color);
  document.title = `${box.name} · ${BASE_TITLE}`;
  const owner = !!api.keys.get(h);
  const liked = new Set(box.liked);
  const items = box.items;

  const askForm = () => box.paused
    ? html`<div class="paused">${I("pause", 18)}${t("paused", { name: box.name })}</div>`
    : html`<form id="ask">
        <textarea name="body" maxlength="500" rows="4" placeholder="${t("askPh")}" required></textarea>
        <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
        <div class="row">
          <button type="button" class="btn ghost small" data-act="idea">${I("dice", 18)}${t("ideas")}</button>
          <span class="grow"></span><span class="count muted small">0/500</span>
        </div>
        <button class="btn primary wide" type="submit">${I("send", 18)}${t("send")}</button>
      </form>`;

  mount(html`
    ${owner ? html`<a class="ownerbar" href="#/inbox/${h}">${I("inbox", 18)}<span class="grow">${t("yourBox")}</span>${t("openInbox")}${I("arrow", 16)}</a>` : ""}
    <section class="profile">
      ${avatar(box, "lg")}
      <h1>${box.name}</h1>
      <p class="muted">@${box.handle}</p>
    </section>
    <section class="askcard" id="askcard">
      <div class="band">${box.prompt || t("promptDefault")}</div>
      <div class="body">${askForm()}</div>
    </section>
    <p class="anon">${I("lock", 16)}${t("anon")}</p>
    <section class="answers">
      <h2>${t("answers", { n: items.length })}</h2>
      ${items.length ? items.map((q) => answerItem(box, q, liked.has(q.id), owner)) : html`<p class="empty">${t("noAnswers")}</p>`}
    </section>
    <p class="center foot"><a class="btn ghost" href="#/">${t("makeOwn")}${I("arrow", 16)}</a></p>`, {
    idea: () => {
      const list = t("ideasList"), ta = $("#ask textarea");
      let pick;
      do pick = list[Math.floor(Math.random() * list.length)]; while (pick === ta.value && list.length > 1);
      ta.value = pick;
      ta.dispatchEvent(new Event("input"));
    },
    again: () => { $("#askcard .body").innerHTML = askForm()[R]; wireAsk(); },
    like: async (el) => {
      try {
        const r = await api.like(el.dataset.id);
        el.classList.toggle("on", r.on);
        el.setAttribute("aria-pressed", r.on);
        el.querySelector("span").textContent = r.likes || "";
      } catch (e) { toast(errText(e)); }
    },
    permalink: (el) => shareUrl(api.links.answer(h, el.dataset.id), box.name),
    img: (el) => {
      const q = items.find((x) => x.id === el.dataset.id);
      showImage(answerCard(box, q), `${h}-${q.id.slice(0, 6)}.png`);
    },
  });

  function wireAsk() {
    const form = $("#ask");
    if (!form) return;
    const ta = form.body, count = form.querySelector(".count");
    ta.addEventListener("input", () => { count.textContent = `${[...ta.value].length}/500`; });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (form.website.value) return; // bots fill hidden fields
      const body = ta.value.trim();
      if (!body) return;
      const btn = form.querySelector("[type=submit]");
      busy(btn, true, t("sending"));
      try {
        await api.ask(h, body);
        $("#askcard .body").innerHTML = html`<div class="sent">
          <span class="tick">${I("check", 28)}</span>
          <h3>${t("sentTitle")}</h3><p class="muted">${t("sentSub", { name: box.name })}</p>
          <div class="row stretch"><button class="btn ghost" data-act="again">${t("askAgain")}</button>
          <a class="btn primary" href="#/">${t("makeOwn")}</a></div></div>`[R];
      } catch (err) { toast(errText(err)); busy(btn, false); }
    });
  }
  wireAsk();
}

// ======================================= ONE ANSWER ===========================================
async function viewOne(h, id) {
  loading();
  let q;
  try { q = await api.question(h, id); } catch (e) { return failed(e, () => viewOne(h, id)); }
  if (!q) { location.replace(`#/@${h}`); return; }
  accent(q.color);
  const box = { name: q.name, handle: q.handle, color: q.color };
  document.title = `${q.body.slice(0, 40)} · ${box.name}`;
  mount(html`
    <a class="back" href="#/@${h}">${I("back", 18)}${t("backTo", { name: box.name })}</a>
    <section class="answers solo">${answerItem(box, q, false, false)}</section>
    <p class="center"><a class="btn primary" href="#/@${h}">${I("send", 18)}${t("storyFooter").replace(" ↓", "")}</a></p>`, {
    like: async (el) => {
      try {
        const r = await api.like(id);
        el.classList.toggle("on", r.on);
        el.querySelector("span").textContent = r.likes || "";
      } catch (e) { toast(errText(e)); }
    },
    permalink: () => shareUrl(location.href, box.name),
    img: () => showImage(answerCard(box, q), `${h}-${id.slice(0, 6)}.png`),
  });
}

// ========================================== INBOX =============================================
function needKey(h, wrong) {
  accent();
  mount(html`<div class="empty big">
    <span class="tick muted">${I("lock", 28)}</span>
    <h3>${wrong ? t("keyWrong") : t("needKey")}</h3>
    <p class="muted">${t("needKeySub")}</p>
    <div class="row"><input id="ownerlink" placeholder="${t("pasteOwner")}"><button class="btn primary" data-act="openlink">${t("open")}</button></div>
    <p><a href="#/@${h}">@${h}</a> · <a href="#/">${t("home")}</a></p></div>`, {
    openlink: () => {
      const m = $("#ownerlink").value.trim().match(/#\/inbox\/([a-z0-9_]{3,20})\?k=([a-z0-9]{24,})/i);
      if (!m) return toast(t("badOwnerLink"));
      location.hash = `#/inbox/${m[1].toLowerCase()}?k=${m[2]}`;
    },
  });
}

const TABS = [
  ["new", (q) => q.status === "new" || q.status === "read"],
  ["answered", (q) => q.status === "answered"],
  ["archived", (q) => q.status === "archived"],
  ["filtered", (q) => q.status === "filtered"],
];

async function viewInbox(h, k) {
  if (k) {
    api.keys.set(h, k);
    history.replaceState(null, "", `#/inbox/${h}`); // keep the key out of the address bar
  }
  if (!api.keys.get(h)) return needKey(h);
  loading();
  let data;
  try { data = await api.inbox(h); }
  catch (e) {
    if (/AB_KEY/.test(e.message)) { api.keys.drop(h); return needKey(h, true); }
    return failed(e, () => viewInbox(h));
  }

  let box = data.box, items = data.items;
  let tab = "new", query = "";
  const fresh = new Set(items.filter((q) => q.status === "new").map((q) => q.id));
  let known = new Set(items.map((q) => q.id));
  let unseen = 0;
  const byId = (id) => items.find((q) => q.id === id);

  function header() {
    accent(box.color);
    return html`
      <section class="ibar">
        <a href="#/@${box.handle}" class="who">${avatar(box)}<span><b>${box.name}</b><small class="muted">@${box.handle}</small></span></a>
        <span class="grow"></span>
        ${"Notification" in window && Notification.permission !== "granted"
          ? html`<button class="icon" data-act="notify" aria-label="${t("notify")}" title="${t("notifyHint")}">${I("bell")}</button>` : ""}
        <button class="icon" data-act="settings" aria-label="${t("settings")}">${I("gear")}</button>
      </section>
      ${box.paused ? html`<button class="paused wide" data-act="resume">${I("pause", 18)}${t("pauseBox")} · ${t("pauseHint")}</button>` : ""}
      <section class="sharebar">
        <span class="url">${api.links.short(box.handle)}</span>
        <button class="chip" data-act="copylink">${I("copy", 16)}${t("copyLink")}</button>
        <button class="chip" data-act="sharelink">${I("share", 16)}</button>
        <button class="chip" data-act="invite">${I("image", 16)}${t("storyLink")}</button>
      </section>
      <nav class="tabs" id="tabs"></nav>
      <div class="searchrow" id="searchrow">${I("search", 18)}<input id="search" type="search" placeholder="${t("search")}"></div>
      <section id="list" class="list"></section>`;
  }

  const card = (q) => {
    const isNew = fresh.has(q.id);
    const acts = {
      new: html`<button class="btn primary small" data-act="answer" data-id="${q.id}">${I("pen", 16)}${t("answer")}</button>
        <button class="chip" data-act="archive" data-id="${q.id}" aria-label="${t("archive")}">${I("archive", 16)}</button>
        <button class="chip" data-act="img" data-id="${q.id}" aria-label="${t("image")}">${I("image", 16)}</button>`,
      read: null,
      answered: html`<button class="chip" data-act="answer" data-id="${q.id}">${I("pen", 16)}${t("editAnswer")}</button>
        <button class="chip ${q.public ? "on" : ""}" data-act="toggle" data-id="${q.id}">${I(q.public ? "eye" : "eyeOff", 16)}${q.public ? t("public") : t("private")}</button>
        <button class="chip" data-act="img" data-id="${q.id}" aria-label="${t("image")}">${I("image", 16)}</button>`,
      archived: html`<button class="chip" data-act="unarchive" data-id="${q.id}">${I("unarchive", 16)}${t("unarchive")}</button>`,
      filtered: html`<button class="chip" data-act="unarchive" data-id="${q.id}">${I("unarchive", 16)}${t("unarchive")}</button>`,
    };
    acts.read = acts.new;
    return html`<article class="qcard ${isNew ? "fresh" : ""}">
      <div class="meta">${isNew ? html`<span class="dot"></span>` : ""}<span class="muted small">${ago(q.at)}</span>
        ${q.pinned ? html`<span class="tag">${I("pin", 14)}${t("pin")}</span>` : ""}
        ${q.likes ? html`<span class="muted small">${I("heart", 14)} ${q.likes}</span>` : ""}
        <span class="grow"></span>
        <button class="icon small" data-act="more" data-id="${q.id}" aria-label="${t("more")}">${I("more", 18)}</button></div>
      <p class="q">${q.body}</p>
      ${q.answer ? html`<div class="a"><p>${q.answer}</p></div>` : ""}
      <div class="row wrap">${acts[q.status]}</div>
    </article>`;
  };

  function renderList() {
    const counts = Object.fromEntries(TABS.map(([k, f]) => [k, items.filter(f).length]));
    $("#tabs").innerHTML = TABS.map(([k]) => html`<button class="tab ${tab === k ? "on" : ""}" data-act="tab" data-tab="${k}">
      ${t("tab" + k[0].toUpperCase() + k.slice(1))}${counts[k] ? html`<span class="n">${counts[k]}</span>` : ""}</button>`[R]).join("");
    const f = TABS.find(([k]) => k === tab)[1];
    const ql = query.toLowerCase();
    const list = items.filter(f).filter((q) => !ql || q.body.toLowerCase().includes(ql) || (q.answer || "").toLowerCase().includes(ql));
    if (tab === "answered") list.sort((a, b) => (b.pinned - a.pinned) || (new Date(b.answered_at) - new Date(a.answered_at)));
    $("#searchrow").hidden = items.length < 6;
    const emptyKey = query ? "emptySearch" : "empty" + tab[0].toUpperCase() + tab.slice(1);
    $("#list").innerHTML = list.length ? list.map((q) => card(q)[R]).join("") : html`<p class="empty">${t(emptyKey)}</p>`[R];
    const n = items.filter((q) => q.status === "new").length;
    document.title = (n ? `(${n}) ` : "") + `${t("inbox")} · ${box.name}`;
  }

  async function refresh() {
    try {
      const d = await api.inbox(box.handle);
      box = d.box; items = d.items;
      const arrived = items.filter((q) => !known.has(q.id) && q.status === "new");
      known = new Set(items.map((q) => q.id));
      if (arrived.length) {
        arrived.forEach((q) => fresh.add(q.id));
        unseen += arrived.length;
        toast(t("newArrived", { n: arrived.length }));
        if (document.hidden && "Notification" in window && Notification.permission === "granted") {
          new Notification(t("newArrived", { n: unseen }), { body: arrived[0].body.slice(0, 120), icon: "icon-512.png", tag: "askbox" });
        }
      }
      renderList();
      markRead();
    } catch (e) {
      // don't forget the key here: a rename in progress can make one poll fail
      if (/AB_KEY/.test(e.message) && !api.keys.get(box.handle)) { stop(); needKey(box.handle, true); }
    }
  }

  let readTimer;
  function markRead() {
    clearTimeout(readTimer);
    readTimer = setTimeout(() => {
      if (document.hidden) return;
      const ids = items.filter((q) => q.status === "new").map((q) => q.id);
      if (!ids.length) return;
      api.setQ(box.handle, ids, { status: "read" }).then(() => {
        ids.forEach((id) => { const q = byId(id); if (q) q.status = "read"; });
        unseen = 0;
        renderList();
      }).catch(() => {});
    }, 2500);
  }

  async function act(fn, okMsg) {
    try { await fn(); if (okMsg) toast(okMsg); await refresh(); }
    catch (e) { toast(errText(e)); }
  }

  function answerSheet(q, thenImage) {
    openSheet(html`<p class="muted small">${t("asked")} · ${ago(q.at)}</p>
      <p class="q big">${q.body}</p>
      <textarea id="ans" rows="5" maxlength="2000" placeholder="${t("answerPh")}">${q.answer || ""}</textarea>
      <label class="switch"><input type="checkbox" id="pub" ${q.status !== "answered" || q.public ? "checked" : ""}>
        <span class="track"></span><span><b>${t("publish")}</b><small class="muted">${t("publishHint")}</small></span></label>
      <div class="row stretch"><button class="btn ghost" data-act="save">${t("save")}</button>
      <button class="btn primary" data-act="saveimg">${I("image", 18)}${t("saveShare")}</button></div>`, {
      save: (el) => save(el, false),
      saveimg: (el) => save(el, true),
    });
    async function save(el, img) {
      const text = $("#ans").value.trim(), pub = $("#pub").checked;
      busy(el, true);
      try {
        await api.answer(box.handle, q.id, text, pub);
        closeSheet();
        fresh.delete(q.id);
        await refresh();
        if (img && text) showImage(answerCard(box, { body: q.body, answer: text }), `${box.handle}-${q.id.slice(0, 6)}.png`);
        else toast(t("saved"));
      } catch (e) { toast(errText(e)); busy(el, false); }
    }
  }

  function moreSheet(q) {
    const pubLink = q.status === "answered" && q.public;
    openSheet(html`<p class="q">${q.body}</p>
      <div class="menu">
        ${q.status === "answered" ? html`<button data-act="pin">${I("pin")}${q.pinned ? t("unpin") : t("pin")}</button>` : ""}
        ${pubLink ? html`<button data-act="link">${I("link")}${t("copyLink")}</button>` : ""}
        <button data-act="img">${I("image")}${t("image")}</button>
        ${q.status !== "archived" ? html`<button data-act="archive">${I("archive")}${t("archive")}</button>`
          : html`<button data-act="unarchive">${I("unarchive")}${t("unarchive")}</button>`}
        <button data-act="block" class="bad">${I("block")}${t("block")}</button>
        <button data-act="del" class="bad">${I("trash")}${t("del")}</button>
      </div>`, {
      pin: () => { closeSheet(); act(() => api.setQ(box.handle, [q.id], { pinned: !q.pinned })); },
      link: () => { closeSheet(); copy(api.links.answer(box.handle, q.id)); },
      img: () => showImage(answerCard(box, q), `${box.handle}-${q.id.slice(0, 6)}.png`),
      archive: () => { closeSheet(); act(() => api.setQ(box.handle, [q.id], { status: "archived" })); },
      unarchive: () => { closeSheet(); act(() => api.setQ(box.handle, [q.id], { status: "read" })); },
      block: async () => { if (await ask(t("blockConfirm"), t("block"))) act(() => api.block(box.handle, q.id), t("blocked")); },
      del: async () => { if (await ask(t("delConfirm"), t("del"))) act(() => api.remove(box.handle, [q.id]), t("deleted")); },
    });
  }

  function settingsSheet() {
    let color = box.color;
    openSheet(html`<h3>${t("settings")}</h3>
      <h4>${t("profile")}</h4>
      <label>${t("name")}<input id="s-name" maxlength="40" value="${box.name}"></label>
      <label>${t("prompt")}<input id="s-prompt" maxlength="120" value="${box.prompt}"></label>
      <div class="field"><span>${t("color")}</span><div class="swatches">${COLORS.map((c) =>
        html`<button type="button" class="sw ${c === color ? "on" : ""}" style="--c:${c}" data-act="color" data-c="${c}" aria-label="${c}"></button>`)}</div></div>
      <label>${t("words")}<textarea id="s-words" rows="2">${box.words.join(", ")}</textarea><small class="hint">${t("wordsHint")}</small></label>
      <button class="btn primary wide" data-act="saveprof">${t("save")}</button>

      <label class="switch sep"><input type="checkbox" id="s-pause" ${box.paused ? "checked" : ""}><span class="track"></span>
        <span><b>${t("pauseBox")}</b><small class="muted">${t("pauseHint")}</small></span></label>

      <div class="sep row"><span class="grow">${t("blockedCount", { n: box.blocked })}</span>
        ${box.blocked ? html`<button class="btn ghost small" data-act="unblock">${t("unblockAll")}</button>` : ""}</div>

      <div class="sep"><h4>${t("ownerLink")}</h4><p class="muted small">${t("ownerLinkHint")}</p>
        <div class="row wrap"><button class="btn ghost small" data-act="copyowner">${I("copy", 16)}${t("copyOwner")}</button>
        <button class="btn ghost small" data-act="rekey">${t("resetKey")}</button></div></div>

      <div class="sep"><h4>${t("changeHandle")}</h4><p class="muted small">${t("changeHandleHint")}</p>
        <div class="row"><span class="prefix grow"><span>/@</span><input id="s-handle" maxlength="20" value="${box.handle}" autocapitalize="off" spellcheck="false"></span>
        <button class="btn ghost small" data-act="rename">${t("save")}</button></div></div>

      <div class="sep"><h4>${t("export")}</h4>
        <div class="row"><button class="btn ghost small" data-act="json">${I("download", 16)}${t("exportJson")}</button>
        <button class="btn ghost small" data-act="csv">${I("download", 16)}${t("exportCsv")}</button></div></div>

      <div class="sep danger-zone"><h4>${t("danger")}</h4><p class="muted small">${t("dangerHint")}</p>
        <div class="row"><input id="s-confirm" placeholder="${box.handle}" autocapitalize="off"><button class="btn danger small" data-act="drop">${t("del")}</button></div></div>`, {
      color: (el) => {
        color = el.dataset.c;
        document.querySelectorAll("#sheet .sw").forEach((s) => s.classList.toggle("on", s === el));
      },
      saveprof: async (el) => {
        busy(el, true);
        const words = $("#s-words").value.split(/[,，\n]/).map((w) => w.trim()).filter(Boolean);
        try {
          await api.settings(box.handle, { name: $("#s-name").value, prompt: $("#s-prompt").value, color, words });
          closeSheet(); await refresh(); mountInbox(); toast(t("saved"));
        } catch (e) { toast(errText(e)); busy(el, false); }
      },
      unblock: () => { closeSheet(); act(() => api.unblockAll(box.handle), t("unblocked")); },
      copyowner: () => copy(api.links.owner(box.handle, api.keys.get(box.handle))),
      rekey: async () => {
        if (!(await ask(t("resetKeyConfirm"), t("resetKey")))) return;
        const k = api.newKey();
        try { await api.rekey(box.handle, k); api.keys.set(box.handle, k); saveKeyFirst(box.handle, k); toast(t("resetDone")); }
        catch (e) { toast(errText(e)); }
      },
      rename: async (el) => {
        const n = $("#s-handle").value.toLowerCase().trim();
        if (n === box.handle) return;
        busy(el, true);
        try {
          await api.rename(box.handle, n);
          api.keys.rename(box.handle, n);
          closeSheet();
          location.hash = `#/inbox/${n}`;
        } catch (e) { toast(errText(e)); busy(el, false); }
      },
      json: () => download(`${box.handle}.json`, JSON.stringify({ box, items }, null, 2), "application/json"),
      csv: () => {
        const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
        const rows = [["asked", "status", "public", "pinned", "likes", "question", "answer", "answered"]]
          .concat(items.map((q) => [q.at, q.status, q.public, q.pinned, q.likes, q.body, q.answer, q.answered_at]));
        download(`${box.handle}.csv`, "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n"), "text/csv");
      },
      drop: async () => {
        if ($("#s-confirm").value.trim().toLowerCase() !== box.handle) return toast(t("dangerHint").replace(/[:：]$/, ""));
        try { await api.drop(box.handle); api.keys.drop(box.handle); closeSheet(); toast(t("deleted")); location.hash = "#/"; }
        catch (e) { toast(errText(e)); }
      },
    });
    $("#s-pause").addEventListener("change", async (e) => {
      try { await api.settings(box.handle, { paused: e.target.checked }); await refresh(); mountInbox(); settingsSheet(); }
      catch (err) { toast(errText(err)); }
    });
  }

  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function mountInbox() {
    mount(header(), {
      tab: (el) => { tab = el.dataset.tab; renderList(); },
      answer: (el) => answerSheet(byId(el.dataset.id)),
      archive: (el) => act(() => api.setQ(box.handle, [el.dataset.id], { status: "archived" })),
      unarchive: (el) => act(() => api.setQ(box.handle, [el.dataset.id], { status: "read" })),
      toggle: (el) => { const q = byId(el.dataset.id); act(() => api.setQ(box.handle, [q.id], { public: !q.public })); },
      img: (el) => { const q = byId(el.dataset.id); showImage(answerCard(box, q), `${box.handle}-${q.id.slice(0, 6)}.png`); },
      more: (el) => moreSheet(byId(el.dataset.id)),
      settings: () => settingsSheet(),
      resume: () => act(async () => { await api.settings(box.handle, { paused: false }); }).then(mountInbox),
      notify: async (el) => {
        const p = await Notification.requestPermission();
        if (p === "granted") { el.remove(); toast(t("notifyOn")); }
      },
      copylink: () => copy(api.links.ask(box.handle)),
      sharelink: () => shareUrl(api.links.ask(box.handle), box.prompt || box.name),
      invite: () => showImage(inviteCard(box), `${box.handle}-invite.png`),
    });
    $("#search").value = query;
    $("#search").addEventListener("input", (e) => { query = e.target.value; renderList(); });
    renderList();
  }

  mountInbox();
  markRead();
  const timer = setInterval(() => { if (!document.hidden) refresh(); }, 15000);
  const onVis = () => { if (!document.hidden) refresh(); };
  document.addEventListener("visibilitychange", onVis);
  stop = () => { clearInterval(timer); clearTimeout(readTimer); document.removeEventListener("visibilitychange", onVis); };
}

paintTop();
route();

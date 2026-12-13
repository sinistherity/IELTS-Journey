/* IELTS Journey: course page logic
   1. checks you are logged in (else sends you to login.html)
   2. downloads course.json (the course map) + your progress from Supabase
   3. draws the two module blocks
   4. opening a lesson (URL becomes course.html#g02) downloads that one file and shows it

   PROGRESS (table "progress", one row per student + lesson):
   - read = scrolled to the very end of the lesson. This is what unlocks the next lesson. Automatic.
   - done = "Mark as passed". Manual, the student's own tick. It does NOT unlock anything.

   LOCKING: inside each module the order is  Introduction > lessons in order > Conclusion.
   A lesson opens only when the one before it was read to the end.
   Items with "soon": true in course.json are skipped by the chain and can't be opened. */

const sb = supabase.createClient(
  "https://okmdmucczjiircvorrrq.supabase.co",
  "sb_publishable_rAznIPXrpct00-YOrC-YYQ_pMzmfbv8"
);
const BUCKET = "lessons";
const CHAIN_ACROSS_MODULES = false;   // true = Exam Structure stays locked until Language Proficiency is finished
const ROMAN = ["I", "II", "III", "IV", "V"];

const $ = id => document.getElementById(id);
let course = null;    // parsed course.json
let userId = null;
let meta = {};        // lesson id -> { it, kind: intro|lesson|end, label }
let prev = {};        // lesson id -> id that must be read first (null = free)
let prog = {};        // lesson id -> { read, done }
let openSet = new Set();   // which module rows are unfolded (kept across redraws)
let idxY = 0;         // index scroll position, restored when you come back
let io = null;        // watches the end-of-lesson line

const pad = n => String(n).padStart(2, "0");

/* tiny helper: make an element with a class and text. textContent keeps titles safe */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}
function svg(str) {
  const t = document.createElement("template");
  t.innerHTML = str.trim();
  return t.content.firstChild;
}

/* ---------- icons ---------- */
const SPARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.5l2.3 8.2L22.5 12l-8.2 2.3L12 22.5l-2.3-8.2L1.5 12l8.2-2.3z"/></svg>';
const RING = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/><circle cx="19.2" cy="5.4" r="1.5" fill="currentColor" stroke="none"/></svg>';
const LOCK = '<svg class="i-lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.6 4.6L19 7.6"/></svg>';
const CHEV = '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>';

/* a small orbit-style icon, a bit different for every module row (k = 0,1,2...) */
function orbitIcon(k) {
  const rot = [-28, 32, -58, 64, 12, -42, 52, -14][k % 8];
  const a = [-40, 150, 60, -130, 20, 200, 100, -80][k % 8] * Math.PI / 180;
  const dx = (20 + 17 * Math.cos(a)).toFixed(1), dy = (20 + 6.5 * Math.sin(a)).toFixed(1);
  const centre = [
    '<path d="M20 14.5l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z" fill="currentColor" stroke="none"/>',
    '<circle cx="20" cy="20" r="3.4"/>',
    '<circle cx="20" cy="20" r="6"/><circle cx="20" cy="20" r="1.8" fill="currentColor" stroke="none"/>',
    '<path d="M20 12.5v15M12.5 20h15"/>'
  ][k % 4];
  return svg('<svg class="ico" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true">' +
    '<circle cx="20" cy="20" r="14.5" stroke-opacity=".5"/>' +
    '<g transform="rotate(' + rot + ' 20 20)"><ellipse cx="20" cy="20" rx="17" ry="6.5"/><circle cx="' + dx + '" cy="' + dy + '" r="1.9" fill="currentColor" stroke="none"/></g>' +
    centre + '</svg>');
}

/* download one text file from the private bucket. returns null if it is missing */
async function getFile(path) {
  // signed URL + no-store = always the newest file (plain download can be cached for an hour)
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 60);
  if (error || !data) {
    console.warn("Lesson file not loaded. Path asked for:", JSON.stringify(path), "| Supabase says:", error && error.message);
    return null;
  }
  const r = await fetch(data.signedUrl, { cache: "no-store" });
  if (!r.ok) { console.warn("Lesson file not loaded:", JSON.stringify(path), "| HTTP", r.status); return null; }
  return r.text();
}

/* ---------- 1. start ---------- */
async function start() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { location.replace("login.html"); return; }   // not logged in
  userId = data.session.user.id;

  $("logout").addEventListener("click", async () => {
    await sb.auth.signOut();
    location.replace("login.html");
  });

  const [text, pr] = await Promise.all([
    getFile("course.json"),
    sb.from("progress").select("lesson_id,read,done")
  ]);
  if (pr.error) console.warn("Progress not loaded:", pr.error.message);
  else pr.data.forEach(r => { prog[r.lesson_id] = { read: r.read, done: r.done }; });

  if (!text) {
    $("modules").appendChild(el("p", "err", "Could not load the course list. Try refreshing."));
  } else {
    course = JSON.parse(text);
    buildMeta();
  }

  document.querySelector("main").hidden = false;   // show the page
  $("modules").addEventListener("click", e => {    // the round "passed" tick on a lesson row
    const tk = e.target.closest(".tick");
    if (tk && !tk.disabled) { toggleDone(tk.dataset.id); drawIndex(); }
  });
  $("modules").addEventListener("toggle", e => {   // remember which rows are unfolded
    const d = e.target;
    if (d.matches && d.matches("details.mrow")) d.open ? openSet.add(d.dataset.key) : openSet.delete(d.dataset.key);
  }, true);
  $("mark").addEventListener("click", () => {
    const id = location.hash.slice(1);
    if (meta[id] && meta[id].kind === "lesson") { toggleDone(id); syncMark(id); }
  });
  addEventListener("hashchange", route);
  route();
}

/* ---------- 2. the chain: who has to be read before whom ---------- */
function buildMeta() {
  meta = {}; prev = {};
  let last = null;
  course.modules.forEach(m => {
    if (!CHAIN_ACROSS_MODULES) last = null;
    const full = m.title + " " + m.em, seq = [];
    if (m.intro) { meta[m.intro.id] = { it: m.intro, kind: "intro", label: full + " · Introduction" }; seq.push(m.intro); }
    m.parts.forEach(p => p.lessons.forEach((l, k) => {
      meta[l.id] = { it: l, kind: "lesson", label: p.title + " · Lesson " + pad(k + 1) + " / " + pad(p.lessons.length) };
      seq.push(l);
    }));
    if (m.conclusion) { meta[m.conclusion.id] = { it: m.conclusion, kind: "end", label: full + " · Conclusion" }; seq.push(m.conclusion); }
    seq.filter(x => !x.soon).forEach(x => { prev[x.id] = last; last = x.id; });
  });
}
function isUnlocked(id) {
  const p = prev[id];
  return !p || !!(prog[p] && prog[p].read);
}
function stateOf(it) {
  if (it.soon) return "soon";
  if (!isUnlocked(it.id)) return "locked";
  return prog[it.id] && prog[it.id].read ? "read" : "open";
}
function tagFor(st, kind) {
  return st === "locked" ? "Locked" : st === "soon" ? "Soon" : st === "read" ? "Read" :
    kind === "intro" ? "Start here" : kind === "end" ? "Wrap up" : "";
}

/* save progress: remembered at once, written to Supabase in the background */
function setProg(id, patch) {
  prog[id] = Object.assign({ read: false, done: false }, prog[id], patch);
  sb.from("progress")
    .upsert(Object.assign({ user_id: userId, lesson_id: id }, patch), { onConflict: "user_id,lesson_id" })
    .then(r => { if (r.error) console.warn("Progress not saved:", r.error.message); });
}
function toggleDone(id) {
  setProg(id, { done: !(prog[id] && prog[id].done) });
}

/* ---------- 3. draw the index ---------- */
function tagEl(st, kind) {
  const t = tagFor(st, kind);
  if (!t) return null;
  const g = el("small", "ltag " + st);
  if (st === "locked") g.appendChild(svg(LOCK));
  g.appendChild(el("span", "tt", t));
  return g;
}

/* Introduction / Conclusion: a slim dashed pill, deliberately not styled like a module */
function special(it, kind) {
  if (!it) return null;
  const st = stateOf(it), live = st === "open" || st === "read";
  const n = el(live ? "a" : "div", "msp " + kind + " " + st);
  if (live) n.href = "#" + it.id;
  const g = el("span", "msp-i");
  g.appendChild(svg(kind === "intro" ? SPARK : RING));
  n.appendChild(g);
  n.appendChild(el("span", "k", it.title));
  const t = tagEl(st, kind);
  if (t) n.appendChild(t);
  return n;
}

function lessonRow(l, k) {
  const st = stateOf(l), live = st === "open" || st === "read";
  const done = !!(prog[l.id] && prog[l.id].done);
  const row = el("div", "lrow " + st + (done ? " done" : ""));

  const main = el(live ? "a" : "div", "lmain");
  if (live) main.href = "#" + l.id;
  main.appendChild(el("span", "lnum", pad(k + 1)));
  main.appendChild(el("span", "ltitle", l.title));
  const t = tagEl(st, "lesson");
  if (t) main.appendChild(t);
  row.appendChild(main);

  const acts = el("span", "lacts");
  const pr = el("button", "pill sm prac", "Practice");   // not wired up yet
  pr.type = "button"; pr.title = "Coming soon"; pr.setAttribute("aria-disabled", "true");
  const tk = el("button", "tick");
  tk.type = "button"; tk.dataset.id = l.id; tk.disabled = !live;
  tk.setAttribute("aria-pressed", String(done));
  tk.setAttribute("aria-label", "Mark as passed");
  tk.title = done ? "Passed. Click to undo" : "Mark as passed";
  tk.appendChild(svg(CHECK));
  acts.append(pr, tk);
  row.appendChild(acts);
  return row;
}

function drawIndex() {
  const box = $("modules");
  if (!course) return;
  box.textContent = "";
  let ic = 0;

  course.modules.forEach((m, mi) => {
    const blk = el("section", "mblock " + (mi % 2 ? "r" : "l"));

    const head = el("div", "mhead");
    const h2 = el("h2", "", m.title + " ");
    h2.appendChild(el("em", "", m.em));
    head.appendChild(h2);
    head.appendChild(el("span", "mtag", "Module " + m.numeral + " / " + ROMAN[course.modules.length - 1]));
    blk.appendChild(head);
    if (m.blurb) blk.appendChild(el("p", "mblurb", m.blurb));

    const intro = special(m.intro, "intro");
    if (intro) blk.appendChild(intro);

    const parts = el("div", "mparts");
    m.parts.forEach((p, pi) => {
      const key = m.id + "/" + p.title;
      const d = el("details", "mrow");
      d.dataset.key = key;
      if (openSet.has(key)) d.open = true;

      const s = el("summary");
      s.appendChild(orbitIcon(ic++));
      const tx = el("span", "mtxt");
      const mt = el("span", "mt");
      mt.appendChild(el("i", "mn", (pi + 1) + "."));
      mt.appendChild(document.createTextNode(" " + p.title));
      tx.appendChild(mt);
      if (p.desc) tx.appendChild(el("span", "md", p.desc));
      s.appendChild(tx);

      const n = p.lessons.length;
      const passed = p.lessons.filter(l => prog[l.id] && prog[l.id].done).length;
      const r = el("span", "mr");
      r.appendChild(el("span", "mchip", n ? passed + " / " + n : "Soon"));
      r.appendChild(svg(CHEV));
      s.appendChild(r);
      d.appendChild(s);

      const body = el("div", "lbody");
      if (!n) body.appendChild(el("p", "soonp", "Lessons are on the way."));
      p.lessons.forEach((l, k) => body.appendChild(lessonRow(l, k)));
      d.appendChild(body);
      parts.appendChild(d);
    });
    const mbody = el("div", "mbody");
    mbody.appendChild(parts);
    const end = special(m.conclusion, "end");
    if (end) mbody.appendChild(end);
    blk.appendChild(mbody);
    box.appendChild(blk);
  });
}

/* ---------- 4. show index or one lesson, depending on the URL hash ---------- */
function syncMark(id) {
  const d = !!(prog[id] && prog[id].done), b = $("mark");
  b.setAttribute("aria-pressed", String(d));
  b.textContent = d ? "Passed" : "Mark as passed";
}

async function route() {
  if (!course) return;
  const id = location.hash.slice(1);
  const m = meta[id];
  const wasViewer = !$("viewer").hidden;
  if (io) { io.disconnect(); io = null; }

  /* no lesson in the URL, or it is locked / not ready: show the index */
  if (!m || m.it.soon || !isUnlocked(id)) {
    if (id) history.replaceState(null, "", location.pathname + location.search);
    $("viewer").hidden = true;
    $("index").hidden = false;
    drawIndex();
    if (wasViewer) window.scrollTo({ top: idxY, behavior: "instant" });
    return;
  }

  if (!$("index").hidden) idxY = window.scrollY;
  $("index").hidden = true;
  $("viewer").hidden = false;
  $("vtitle").textContent = m.it.title;
  $("veye").textContent = m.label;
  $("mark").hidden = m.kind !== "lesson";
  syncMark(id);
  $("vbody").innerHTML = "<p>Loading…</p>";
  window.scrollTo({ top: 0, behavior: "instant" });

  const html = await getFile(m.it.file);
  if (id !== location.hash.slice(1)) return;   // you already clicked something else
  if (!html) { $("vbody").innerHTML = "<p>This lesson isn't ready yet. Check back soon!</p>"; return; }
  $("vbody").innerHTML = html;

  /* reaching the line under the Practice block = read to the very end */
  if (!(prog[id] && prog[id].read)) {
    io = new IntersectionObserver(es => {
      if (es.some(e => e.isIntersecting)) {
        io.disconnect(); io = null;
        setProg(id, { read: true });
      }
    });
    io.observe($("endmark"));
  }
}

start();

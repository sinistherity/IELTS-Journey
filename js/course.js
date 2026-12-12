/* IELTS Journey: course page logic
   1. checks you are logged in (else sends you to login.html)
   2. downloads course.json from the private "lessons" bucket
   3. draws the course index
   4. when a lesson is clicked (URL becomes course.html#g01) downloads that one file and shows it */

const sb = supabase.createClient(
  "https://okmdmucczjiircvorrrq.supabase.co",
  "sb_publishable_rAznIPXrpct00-YOrC-YYQ_pMzmfbv8"
);
const BUCKET = "lessons";

const $ = id => document.getElementById(id);
let course = null;   // the parsed course.json
let flat = [];       // every lesson in order (for Previous / Next)
let ctx = {};        // lesson id -> label shown above the title

/* tiny helper: make an element with a class and text. textContent keeps titles safe */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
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

  $("logout").addEventListener("click", async () => {
    await sb.auth.signOut();
    location.replace("login.html");
  });

  const text = await getFile("course.json");
  if (!text) {
    $("modules").appendChild(el("p", "err", "Could not load the course list. Try refreshing."));
  } else {
    course = JSON.parse(text);
    buildFlatList();
    drawIndex();
  }

  document.querySelector("main").hidden = false;   // show the page
  addEventListener("hashchange", route);
  route();
}

/* ---------- 2. flat list: intro first, then the lessons of each part ---------- */
function buildFlatList() {
  flat = [];
  course.modules.forEach(m => {
    flat.push(m.intro);
    ctx[m.intro.id] = m.title + " · Introduction";
    m.parts.forEach(p => p.lessons.forEach((l, k) => {
      flat.push(l);
      ctx[l.id] = p.title + " · Lesson " + String(k + 1).padStart(2, "0") + " / " + String(p.lessons.length).padStart(2, "0");
    }));
  });
}

/* ---------- 3. draw the index ---------- */
function lessonLink(l, extraClass) {
  const a = el("a", "row-link " + (extraClass || ""));
  a.href = "#" + l.id;
  a.appendChild(el("span", "", l.title));
  if (l.day) a.appendChild(el("span", "chip", "Day " + l.day));
  return a;
}

function drawIndex() {
  const box = $("modules");
  course.modules.forEach(m => {
    const card = el("section", "card still mod");

    card.appendChild(el("span", "numeral", m.numeral));
    card.appendChild(el("h2", "", m.title));
    card.appendChild(el("p", "blurb", m.blurb));
    card.appendChild(lessonLink(m.intro, "intro"));   // the "start here" row

    m.parts.forEach(p => {
      const part = el("details", "part");
      const sum = el("summary", "", p.title);
      sum.appendChild(el("span", "chip", p.lessons.length + " lessons"));
      part.appendChild(sum);

      if (p.lessons.length === 0) part.appendChild(el("p", "soon", "Coming soon."));
      p.lessons.forEach(l => part.appendChild(lessonLink(l)));
      card.appendChild(part);
    });

    box.appendChild(card);
  });
}

/* ---------- 4. show index or one lesson, depending on the URL hash ---------- */
async function route() {
  if (!course) return;
  const id = location.hash.slice(1);
  const i = flat.findIndex(l => l.id === id);

  if (i === -1) {                       // no lesson in the URL: show the index
    $("viewer").hidden = true;
    $("index").hidden = false;
    return;
  }

  const lesson = flat[i];
  $("index").hidden = true;
  $("viewer").hidden = false;
  $("vtitle").textContent = lesson.title;
  $("veye").textContent = (ctx[id] || "") + (lesson.day ? " · Day " + lesson.day : "");
  $("vbody").innerHTML = "<p>Loading…</p>";
  window.scrollTo(0, 0);

  // Practice button: goes to lesson.practice (an id from course.json) once such pages exist
  const pr = $("practice");
  pr.href = "#" + (lesson.practice || id);
  pr.toggleAttribute("aria-disabled", !lesson.practice);
  $("soon").hidden = !!lesson.practice;

  const html = await getFile(lesson.file);
  if (id !== location.hash.slice(1)) return;   // you already clicked something else
  $("vbody").innerHTML = html ||
    "<p>This lesson isn't ready yet. Check back soon!</p>";
}

start();

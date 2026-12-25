/* Road Trip Planner UI. Plain JavaScript, no build step, runs from a file, a local
   server, or any static host. Data stays in this browser (localStorage). */
(function () {
  const RT = window.RT, U = RT.util, esc = RT.esc;
  const KEY = "rtp:v1";
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const DIETS = ["No restriction","Low carb or carnivore","Vegetarian","Vegan","Gluten free","Seafood friendly"];
  const HINT_TRIP = "rtp:tripHint";
  const APP_VERSION = "0.9.0";
  const REPO = "https://github.com/JBrady0850/road-trip-planner";
  const ICONS = new Set(RT.INTERESTS.map(i => i[0]));
  const icon = (k, cls = "ico") => ICONS.has(k) || k === "feedback" || k === "route" || k === "pin" ? `<svg class="${cls}" aria-hidden="true"><use href="#i-${k}"></use></svg>` : "";

  // ---------- state ----------
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const saved = load();
  const st = RT.state = {
    profile: Object.assign(RT.defaultProfile(), saved.profile || {}),
    trip: saved.trip || null, routes: saved.routes || {}, weather: [], recs: [], findings: [],
    tab: saved.trip ? "trip" : "interview", startDate: saved.startDate || nextFriday(), nights: saved.nights || 4, month: null, busy: "", details: false, open: new Set(), tripHint: false,
    fb: Object.assign({ task: "", ease: "", liked: "", problems: "", ideas: "", device: "", includeTrip: true }, saved.fb || {})
  };
  // Settings a saved profile or an older backup does not have yet get their defaults.
  const fillGroups = p => ["rules","vehicle","lodging","dining","home","cruise","cruiseCost","aiKeys","aiModels"].forEach(k => p[k] = Object.assign(RT.defaultProfile()[k], p[k] || {}));
  fillGroups(st.profile);
  RT.tidyCruiseCost(st.profile, RT_CRUISE_COSTS, RT_PORTS);
  // A port saved as "not on the list" before the list knew its spelling (v0.8.2 and
  // earlier: "Georgetown, Cayman Islands") opens as the listed port.
  (c => { const pl = c.place; if (c.portId || !pl || !pl.q || pl.listed) return;
    const m = RT.matchPort(pl.q, RT_PORTS) || (!pl.missing && RT.nearListedPort(pl, RT_PORTS));
    if (m) { c.portId = m.id; c.place = pl.missing ? null : { q: pl.q, listed: m.id }; } })(st.profile.cruise);
  /* A required time saved empty or out of range goes back to its default (the pace's own time
     for the start and check-in times). On v0.8.5 the phone's clock picker offered only Clear,
     which saved an empty Usual start time or Preferred check-in time. */
  const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)/;
  const fixTimes = p => { const d = RT.defaultProfile(), pace = RT.PACE[(p.rules || {}).pace] || {};
    [["rules", "startTime"], ["rules", "checkinTarget"], ["cruise", "arrive"], ["cruise", "depart"]].forEach(([g, k]) => {
      const o = p[g] = p[g] || {}; if (!TIME_RE.test(String(o[k] || ""))) o[k] = (g === "rules" && pace[k]) || d[g][k]; });
    p.rules.cushionPct = RT.cushion(p.rules); p.vehicle.rangeMiles = RT.rangeMiles(p); };
  fixTimes(st.profile);
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify({ profile: st.profile, trip: st.trip, routes: st.routes, startDate: st.startDate, nights: st.nights, fb: st.fb })); } catch (e) { /* storage blocked: keep working in memory */ } };
  function nextFriday() { const d = new Date(); d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7 || 7) + 28); return d.toISOString().slice(0, 10); }

  // ---------- helpers ----------
  const $ = s => document.querySelector(s);
  const view = $("#view");
  const toast = msg => { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 3200); };
  const money = n => "$" + Math.round(n).toLocaleString();
  const AIS = RT.services;
  // The mark on anything an AI model wrote with the traveler's key.
  const aiTag = by => `<span class="tag ai" title="${esc(by ? `Written by ${by}. UNVERIFIED.` : "Written by AI. UNVERIFIED.")}">AI</span>`;
  const aiWho = t => [...new Set([t.aiBy, ...t.days.flatMap(d => d.stops.map(s => s.ai && s.aiBy))].filter(Boolean))];
  const legText = sec => { const m = Math.round(sec / 60); return m < 90 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`; };
  // A routed drive, with the traveler's cushion beside it when one is set.
  const driveText = sec => RT.cushion(st.profile.rules) ? `${legText(sec)}, ${legText(RT.withCushion(sec, st.profile.rules))} with your cushion` : legText(sec);
  // Saving files works the same way everywhere: the desktop window opens a Save dialog,
  // iPad and iPhone open the share sheet (Save to Files), and every other browser downloads.
  const appleTouch = () => /iPad|iPhone|iPod/.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const blobDownload = f => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([f.text], { type: f.type })); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); };
  async function saveFiles(list, note = "") {
    const what = list.length === 1 ? list[0].name : `${list.length} files`;
    const api = window.pywebview && window.pywebview.api;
    if (api && api.save_file) {
      let saved = [];
      for (const f of list) { try { const where = await api.save_file(f.name, f.text); if (where) saved.push(where); } catch (e) { toast("Could not save: " + e); return; } }
      if (saved.length) toast(`Saved ${saved.length === 1 ? saved[0] : saved.length + " files"}${note}`);
      return;
    }
    if (appleTouch() && navigator.share && navigator.canShare) {
      const files = list.map(f => new File([f.text], f.name, { type: f.type }));
      if (navigator.canShare({ files })) {
        toast("Tap Save to Files to keep it on this device");
        try { await navigator.share({ files }); return; } catch (e) { if (e && e.name === "AbortError") return; }
      }
    }
    list.forEach(blobDownload);
    toast(`Saved ${what}. Look in your Downloads folder.${note}`);
  }
  const download = (name, text, type = "text/plain") => saveFiles([{ name, text, type }]);
  const slug = s => (s || "trip").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const field = (label, inner, cls = "") => `<div class="field ${cls}"><label>${label}</label>${inner}</div>`;
  /* Times are set with three of the app's own dropdowns (hour, minutes, AM or PM), never the
     phone's clock picker: on some Android phones that picker has only Clear and Cancel, so no
     time could be saved. kind is "timebind" (a profile setting) or "timetrip" (a stop on the
     trip). A time off the 5-minute steps (9:18, or 2:13 p.m. worked out by the planner) keeps
     its own minutes. optional adds a blank hour that clears the time. */
  const timeSel = (label, kind, path, value, { optional = false, live = false } = {}) => {
    const m = TIME_RE.exec(value || ""), h24 = m ? +m[1] : null, mi = m ? +m[2] : 0;
    const h = h24 == null ? "" : String(h24 % 12 || 12), ap = h24 != null && h24 >= 12 ? "PM" : "AM";
    const mins = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]; if (!mins.includes(mi)) mins.push(mi); mins.sort((a, b) => a - b);
    const opt = (v, t, on) => `<option value="${v}"${on ? " selected" : ""}>${t}</option>`;
    const hours = (optional || h24 == null ? opt("", "--", h === "") : "") + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(x => opt(x, x, String(x) === h)).join("");
    const mm = mins.map(x => { const t = String(x).padStart(2, "0"); return opt(t, t, x === mi); }).join("");
    return field(label, `<span class="tsel" role="group" aria-label="${esc(label)}" data-${kind}="${esc(path)}"${live ? ' data-live="1"' : ""}>`
      + `<select data-tpart="h" aria-label="${esc(label)}, hour">${hours}</select>`
      + `<select data-tpart="m" aria-label="${esc(label)}, minutes">${mm}</select>`
      + `<select data-tpart="ap" aria-label="${esc(label)}, AM or PM">${opt("AM", "AM", ap === "AM")}${opt("PM", "PM", ap === "PM")}</select></span>`, "tfield");
  };
  /* A date is a month and a day from the app's own dropdowns, for the same reason. The months
     run from this one to the month of the stop (`until`), and always hold the saved date. */
  const dateSel = (label, value, until) => {
    const now = new Date(), months = [], cur = (value || "").slice(0, 7), day = (value || "").slice(8, 10);
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`, list = [today, cur, (until || "").slice(0, 7)].filter(Boolean).sort();
    for (let [y, m] = list[0].split("-").map(Number); months.length < 60; m === 12 ? (y++, m = 1) : m++) { const k = `${y}-${String(m).padStart(2, "0")}`; months.push(k); if (k >= list[list.length - 1]) break; }
    const opt = (v, t, on) => `<option value="${v}"${on ? " selected" : ""}>${t}</option>`;
    return field(label, `<span class="dsel" role="group" aria-label="${esc(label)}"><select data-dpart="m" aria-label="${esc(label)}, month">${opt("", "Month", !cur)}${months.map(k => opt(k, `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`, k === cur)).join("")}</select>`
      + `<select data-dpart="d" aria-label="${esc(label)}, day">${opt("", "Day", !day)}${Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, "0")).map(x => opt(x, +x, x === day)).join("")}</select></span>`, "dfield");
  };
  const num = (path, v, attrs = "") => `<input type="number" data-bind="${path}" value="${esc(v)}" ${attrs}>`;
  const getPath = p => p.split(".").reduce((o, k) => o?.[k], st);
  const setPath = (p, v) => { const ks = p.split("."); const last = ks.pop(); const o = ks.reduce((x, k) => x[k], st); o[last] = v; };
  const tripStates = () => { if (!st.trip) return []; const s = new Set(st.trip.states || []); if (st.profile.home.state) { const h = RT_STATE_BY_NAME[st.profile.home.state.toLowerCase()]; if (h) s.add(h.abbr); } return [...s]; };

  // ---------- tabs ----------
  function setTab(t) { if (t === "destinations" && needsCity()) resolveCity().then(() => { if (st.tab === "destinations") render(); });
    st.tab = t; document.querySelectorAll("#tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === t))); render(); view.focus(); window.scrollTo(0, 0); }
  $("#tabs").addEventListener("click", e => { const b = e.target.closest("button[data-tab]"); if (b) setTab(b.dataset.tab); });

  function render() {
    const fn = { interview: vInterview, destinations: vDestinations, trip: vTrip, navigate: vNavigate, weather: vWeather, budget: vBudget, tracker: vTracker, cruise: vCruise, cruisecost: vCruiseCost, settings: vSettings, feedback: vFeedback }[st.tab];
    view.innerHTML = fn() + stepBar(st.tab);
    persist();
    if (st.tab === "cruisecost") costRoute();
  }

  // ---------- artwork ----------
  // The look borrows from American highway signs: a green guide sign over the road,
  // rank shown as a marker post, and a small scene on every trip card. All drawn
  // inline so the app still works offline and from a downloaded folder.
  function hero() {
    return `<section class="hero" aria-labelledby="hero-title">
      <svg class="hero-art" viewBox="0 0 1200 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <defs><linearGradient id="hsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sky-top"/><stop offset="1" class="sky-low"/></linearGradient></defs>
        <rect width="1200" height="300" fill="url(#hsky)"/>
        <circle cx="905" cy="92" r="34" class="sun"/>
        <path class="far" d="M0 190 L120 120 L210 165 L330 95 L450 170 L560 130 L700 185 L700 300 L0 300Z"/>
        <path class="sea" d="M700 182 C800 176 980 180 1200 172 L1200 300 L700 300Z"/>
        <path class="wave" d="M760 205 q15 -6 30 0 t30 0 M900 220 q15 -6 30 0 t30 0 M1040 198 q15 -6 30 0 t30 0"/>
        <path class="head" d="M985 190 C1030 150 1110 140 1200 150 L1200 300 L960 300Z"/>
        <g class="lh" transform="translate(1088 70)"><path class="beam" d="M10 18 L-120 0 L-120 30Z"/><rect x="2" y="10" width="16" height="12" class="lamp"/><path class="tower" d="M0 24 L20 24 L25 82 L-5 82Z"/><path class="band" d="M-1.5 40 L21.5 40 L22.6 52 L-2.6 52Z"/><path class="band" d="M-3.4 64 L23.4 64 L24.3 74 L-4.3 74Z"/><path class="cap" d="M-2 10 L22 10 L10 2Z"/></g>
        <path class="near" d="M0 230 C160 200 300 215 470 196 C560 188 640 205 720 214 L720 300 L0 300Z"/>
        <path class="road" d="M330 300 C420 262 520 236 585 214 C612 205 640 200 660 197 L672 198 C652 204 628 212 606 222 C540 250 480 278 470 300Z"/>
        <path class="dash" d="M400 300 C470 268 548 238 600 216 C626 206 646 201 666 198"/>
      </svg>
      <div class="sign"><p class="sign-kicker">${icon("route")}Road Trip Planner</p><h1 id="hero-title">Plan a road trip</h1>
        <p class="sign-sub">Three questions. Ranked trips. One tap to a checked itinerary.</p></div>
    </section>`;
  }
  // A small scene for a trip card, chosen from what the trip is about.
  const DESERT = new Set(["AZ", "UT", "NV", "NM"]);
  function sceneKind(d) {
    const t = new Set(d.tags), st0 = d.states[0];
    if (d.fly) return "island";
    if (t.has("lighthouses")) return "lighthouse";
    if (t.has("beach")) return "coast";
    if (DESERT.has(st0)) return "desert";
    if (t.has("waterfalls")) return "falls";
    if (t.has("parks") || t.has("hiking")) return "peaks";
    if (t.has("town") || t.has("food")) return "town";
    return "plains";
  }
  const SCENE = {
    lighthouse: `<path class="sea" d="M0 50 C80 46 200 48 320 44 L320 80 L0 80Z"/><path class="wave" d="M30 62 q10 -4 20 0 t20 0 M120 70 q10 -4 20 0 t20 0"/><path class="head" d="M140 56 C180 36 250 32 320 36 L320 80 L120 80Z"/><g transform="translate(196 17)"><path class="beam" d="M6 10 L-70 0 L-70 18Z"/><rect x="1" y="6" width="10" height="7" class="lamp"/><path class="tower" d="M0 14 L12 14 L15 46 L-3 46Z"/><path class="band" d="M-1 24 L13 24 L13.7 31 L-1.7 31Z"/><path class="cap" d="M-1 6 L13 6 L6 1Z"/></g>`,
    coast: `<path class="sea" d="M0 46 C90 42 220 46 320 42 L320 80 L0 80Z"/><path class="wave" d="M40 58 q10 -4 20 0 t20 0 M180 64 q10 -4 20 0 t20 0"/><path class="sand" d="M0 66 C100 60 220 64 320 60 L320 80 L0 80Z"/><circle cx="250" cy="22" r="11" class="sun"/>`,
    desert: `<circle cx="70" cy="22" r="11" class="sun"/><path class="mesa" d="M0 80 L0 52 L40 52 L48 40 L110 40 L118 52 L170 52 L176 46 L232 46 L240 58 L320 58 L320 80Z"/><path class="cactus" d="M268 70 L268 46 M268 56 L260 56 L260 48 M268 52 L276 52 L276 44"/>`,
    falls: `<path class="far" d="M0 80 L0 30 L50 12 L110 22 L140 28 L140 80Z"/><path class="far" d="M180 80 L180 28 L230 14 L320 26 L320 80Z"/><path class="cliff" d="M120 80 L120 28 L142 26 L142 80Z M178 80 L178 26 L200 28 L200 80Z"/><path class="fall" d="M142 26 L178 26 L180 70 L140 70Z"/><path class="stream" d="M150 30 V66 M160 28 V68 M170 30 V66"/><path class="pool" d="M96 68 C140 62 180 62 224 68 L224 80 L96 80Z"/><path class="wave" d="M140 72 q10 -3 20 0 t20 0"/>`,
    peaks: `<path class="far" d="M0 80 L0 56 L70 18 L120 46 L180 12 L250 50 L320 30 L320 80Z"/><path class="snow" d="M58 25 L70 18 L82 25 L76 28 L70 24 L64 28Z M168 19 L180 12 L192 19 L186 22 L180 18 L174 22Z"/><path class="near" d="M0 80 L0 66 C80 56 200 62 320 58 L320 80Z"/>`,
    town: `<path class="bld" d="M30 80 V44 H62 V80 Z M70 80 V30 H96 V80 Z M104 80 V50 H140 V80 Z M210 80 V38 H236 V80 Z M244 80 V54 H290 V80 Z"/><path class="win" d="M76 36 h6 v6 h-6z M86 36 h6 v6 h-6z M76 48 h6 v6 h-6z M86 48 h6 v6 h-6z M216 46 h6 v6 h-6z M226 46 h6 v6 h-6z"/><circle cx="180" cy="20" r="10" class="sun"/>`,
    island: `<path class="sea" d="M0 54 C100 50 220 54 320 50 L320 80 L0 80Z"/><path class="far" d="M90 56 L150 18 L170 22 L230 56Z"/><path class="smoke" d="M156 16 C150 8 166 6 160 0"/><path class="palm" d="M262 60 C264 46 266 36 264 26 M264 26 C252 22 244 26 240 30 M264 26 C276 20 286 24 290 30 M264 26 C262 16 256 12 250 12"/>`,
    plains: `<circle cx="240" cy="24" r="11" class="sun"/><path class="far" d="M0 62 C70 50 160 58 230 50 C270 46 300 50 320 48 L320 80 L0 80Z"/><path class="near" d="M0 80 L0 70 C90 64 200 70 320 66 L320 80Z"/><path class="fence" d="M20 72 V62 M50 71 V61 M80 71 V61 M110 72 V62 M20 65 H110"/>`
  };
  const scene = d => `<svg class="scene scene-${sceneKind(d)}" viewBox="0 0 320 80" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><rect class="sky" width="320" height="80"/>${SCENE[sceneKind(d)]}</svg>`;
  // Fishing: when the traveler picks it, every page that plans the trip links each
  // state's official page for buying a fishing license online (data/states.js).
  const fishingOn = () => st.profile.interests.includes("fishing");
  const fishLinks = states => [...new Set(states)].map(a => RT_STATE_BY_ABBR[a]).filter(s => s && s.fish).map(s => `<a href="${esc(s.fish)}" target="_blank" rel="noopener">${esc(s.name)} fishing license</a>`).join(" · ");
  const fishLine = states => { const l = fishingOn() ? fishLinks(states) : ""; return l ? `<p class="small fish-license">${icon("fishing")}<span>Buy online: ${l}</span></p>` : ""; };
  // On the Plan page, as soon as Fishing is picked: the chosen state's license page, or
  // where each trip shows its own.
  const fishPlan = p => {
    if (!p.interests.includes("fishing")) return "";
    const links = p.destState ? fishLinks([p.destState]) : "";
    return `<p class="small fish-license fish-plan">${icon("fishing")}<span>${links ? `Buy your fishing license online: ${links}. Every trip also links the license page for its own state.` : "Fishing license: every trip card, the itinerary, and the booking checklist link the official page to buy one online for the trip's state. Pick a state in Where to and its link shows here."}</span></p>`;
  };
  const experiencesList = (list, cls = "") => list && list.length ? `<div class="exp ${cls}"><p class="exp-title">Only here</p><ul>${list.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "";

  // ---------- step bar ----------
  // Planning runs in six steps; every step page ends with Back and Next so the way
  // forward is always the button at the bottom.
  const FLOW = [["interview", "Plan"], ["destinations", "Trips"], ["trip", "Itinerary"], ["navigate", "Navigate"], ["weather", "Weather & Roads"], ["budget", "Budget & Booking"]];
  function stepBar(tab) {
    const i = FLOW.findIndex(f => f[0] === tab); if (i < 0) return "";
    const n = FLOW.length, prev = FLOW[i - 1], next = FLOW[i + 1], to = `<span aria-hidden="true">&rarr;</span>`;
    let go = "";
    const cruising = st.profile.cruise.on;
    if (tab === "interview") go = cruising ? `<button class="btn big step-next" data-act="findPorts">Next: Show me port plans ${to}</button>` : `<button class="btn big step-next" data-act="findDest">Next: Show me trips ${to}</button>`;
    else if (tab === "destinations" && cruising) { const port = cruisePort(), first = port ? RT.portDay(st.profile, port, cruiseOpts()).plans[0] : null;
      go = (first ? `<button class="btn big step-next" data-act="cruiseUse" data-plan="${first.key}">Next: Build the itinerary (${esc(first.label.toLowerCase())}) ${to}</button>` : "") + (st.trip ? `<button class="btn ghost" data-act="go" data-t="trip">Keep my current trip</button>` : ""); }
    else if (tab === "destinations") go = (st.recs.length ? `<button class="btn big step-next" data-act="build" data-i="0">${st.recs[0].pick ? `Next: Build the ${esc(st.recs[0].dest.name)} trip` : "Next: Build the best match"} ${to}</button>` : "") + (st.trip ? `<button class="btn ghost" data-act="go" data-t="trip">Keep my current trip</button>` : "");
    else if (!st.trip) go = `<button class="btn big step-next" data-act="go" data-t="interview">Plan a trip first</button>`;
    else if (!next) go = `<button class="btn big step-next" data-act="saveTrip">Save my trip</button><button class="btn ghost" data-act="go" data-t="feedback">Give feedback</button>`;
    else go = `<button class="btn big step-next" data-act="go" data-t="${next[0]}">Next: ${esc(next[1])} ${to}</button>`;
    const back = prev ? `<button class="btn ghost step-back" data-act="go" data-t="${prev[0]}"><span aria-hidden="true">&larr;</span> Back: ${esc(prev[1])}</button>` : "";
    const dots = FLOW.map((f, k) => `<span class="dot ${k < i ? "done" : k === i ? "on" : ""}"></span>`).join("");
    return `<nav class="stepbar noprint" aria-label="Planning steps"><div class="step-where"><span class="step-count">Step ${i + 1} of ${n}</span><span class="step-name">${esc(cruising && tab === "destinations" ? "Port plans" : FLOW[i][1])}</span><span class="dots" aria-hidden="true">${dots}</span></div><div class="step-actions">${back}${go}</div></nav>`;
  }

  // ---------- cruise port day ----------
  // The Cruise Day tab: a port, the ship's arrival and departure, and the same
  // interests as a road trip. Places are fitted between "off the ship" and "all
  // aboard" three ways (RT.portDay). Typed text that names a listed port picks it
  // (RT.matchPort), written as one word or two. A map answer within 5 km of a listed
  // port uses that port (RT.nearListedPort). Any other port is looked up once and gets the listed-port and
  // catalog places within reach (RT.typedPort); the answer is dropped if the typed text
  // changed meanwhile (lesson L-029).
  const cruiseTypedPort = () => {
    const c = st.profile.cruise, pl = c.place;
    if (c.portId || !pl || pl.missing || pl.q !== (c.typed || "").trim() || !Number.isFinite(+pl.lat) || !Number.isFinite(+pl.lon)) return null;
    return RT.typedPort({ label: String(pl.label), lat: +pl.lat, lon: +pl.lon, cc: String(pl.cc || "") }, RT_CATALOG, RT_PORTS);
  };
  const cruisePort = () => { const c = st.profile.cruise; return c.portId ? RT_PORTS.find(x => x.id === c.portId) || null : cruiseTypedPort(); };
  const cruiseOpts = () => { const c = st.profile.cruise; return { arrive: c.arrive, depart: c.depart, buffer: +c.buffer, line: c.line }; };
  const cruiseDate = () => st.profile.cruise.date || st.startDate;
  const planBlurb = {
    excursion: "Book through the cruise line. The line times the return to the ship; ask it what happens if a tour runs late. Viator and GetYourGuide tours are independent: the ship does not wait for them.",
    driver: "A taxi or hired driver takes you to each place and waits. Agree the price and the return time before you leave the pier.",
    rental: "You drive yourself. Allow time to pick up and return the car, and to park at each place."
  };
  function cruiseOut() {
    const c = st.profile.cruise, port = cruisePort();
    if (!port) {
      const miss = c.place && c.place.missing && c.place.q === (c.typed || "").trim();
      return `<div class="card"><p class="muted">${miss ? `Could not find ${esc(c.typed)}. Check the spelling, or pick a port from the list.` : "Pick your port above, or type a port or town and tap Find."}</p></div>`;
    }
    const d = RT.portDay(st.profile, port, cruiseOpts()), tn = RT.TENDER[port.tender] || RT.TENDER.unknown, links = RT.portLinks(port, c.line);
    const allAboard = U.fromMin(U.toMin(c.depart) - (+c.buffer || 0));
    const head = d.windowMin > 0 ? `<p><b>Off the ship about ${U.hm12(d.ashore)}</b> Be back at the pier by <b>${U.hm12(d.backBy)}</b> All aboard is ${U.hm12(allAboard)}, and the ship leaves at ${U.hm12(c.depart)} You have about ${Math.floor(d.windowMin / 60)} h ${d.windowMin % 60} min ashore.</p>` : "";
    const notes = [`<li><b>${esc(tn[0])}.</b> ${esc(tn[1])}</li>`, ...d.warnings.map(w => `<li>${esc(w)}</li>`)].join("");
    const cards = d.plans.map(pl => {
      const cost = pl.cost ? `<p class="small cost">Rough estimate: ${money(pl.cost[0])} to ${money(pl.cost[1])}${pl.key === "driver" ? " for the vehicle" : " for the day, with fuel and parking"}. Prices vary: confirm before you go.</p>` : `<p class="small cost">Price: see the cruise line's page.</p>`;
      const fills = (pl.extra || []).filter(Boolean).length;
      const stops = pl.stops.map((s, i) => `<li><b>${U.hm12(s.arrive)}</b> ${esc(s.name)} <span class="small muted">(${s.minutes} min)</span>${pl.extra && pl.extra[i] ? ` <span class="small muted fill-note">Not one of your interests</span>` : ""}</li>`).join("");
      const fillNote = !fills ? "" : fills === pl.stops.length ? `<p class="small">No place near this port matches your interests, so the plan shows the nearest places.</p>` : `<p class="small muted">Places marked "Not one of your interests" fill the rest of the day.</p>`;
      const tourLinks = links.tours.map(t => `<li><a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.label)}: ${esc(port.name)} tours (independent sellers)</a></li>`).join("");
      const lk = pl.key === "excursion" ? `${links.lines.map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a></li>`).join("")}<li><a href="${esc(links.lineSearch)}" target="_blank" rel="noopener">Search ${esc(port.name)} excursions on the web</a></li><li><a href="${esc(links.independent)}" target="_blank" rel="noopener">Independent local tours (web search)</a></li>${tourLinks}`
        : pl.key === "driver" ? `<li><a href="${esc(links.taxi)}" target="_blank" rel="noopener">Taxi and private drivers near the pier (map)</a></li><li><a href="${esc(links.independent)}" target="_blank" rel="noopener">Private tours for cruise passengers (web search)</a></li>${tourLinks}`
        : `<li><a href="${esc(links.rental)}" target="_blank" rel="noopener">Car rental near the pier (map)</a></li>`;
      return `<div class="card plan-card" data-plan="${pl.key}"><h3>${esc(pl.label)}</h3><p class="small muted">${esc(planBlurb[pl.key])}</p>
        <p class="small">Back at the pier about <b>${U.hm12(pl.backAboard)}</b> (${pl.spareMin} min to spare).</p>
        ${pl.stops.length ? `<ol class="plan-stops">${stops}</ol>${fillNote}` : `<p class="small">No catalog places fit within reach of this port. Open it as an itinerary and add your own stops.</p>`}${cost}<ul class="small links">${lk}</ul>
        <button class="btn" data-act="cruiseUse" data-plan="${pl.key}">Use this plan as my itinerary</button></div>`;
    }).join("");
    const typedNote = port.id === "typed" ? `<p class="small">This port is not on the list. Its places come from nearby listed ports and road trips within about an hour in a straight line, and some may be across water: check that you can reach each one from your pier.</p>` : "";
    return `<div class="card"><h2 style="margin-top:0">${esc(port.name)}</h2>${head}${typedNote}<ul class="small cruise-notes">${notes}</ul>
      <p class="small muted">Times, prices, and whether a ship docks or anchors are estimates: confirm each on your ship's daily schedule. Place hours and fees change.</p></div>
      ${d.plans.length ? `<div class="plan-grid">${cards}</div>` : ""}`;
  }
  // Port, ship times, and line: the same fields on the Cruise Day tab and on the Plan
  // step when Where to is "Cruise port".
  function cruiseFields(c) {
    const regions = [...new Set(RT_PORTS.map(x => x.region))];
    const ports = regions.map(r => `<optgroup label="${esc(r)}">${RT_PORTS.filter(x => x.region === r).sort((a, b) => a.name.localeCompare(b.name)).map(x => `<option value="${esc(x.id)}" ${c.portId === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</optgroup>`).join("");
    const lines = ["", ...RT.CRUISE_LINES.map(l => l[0])].map(l => `<option value="${esc(l)}" ${c.line === l ? "selected" : ""}>${l || "Not sure or other"}</option>`).join("");
    const buf = [30, 45, 60, 90].map(m => `<option value="${m}" ${+c.buffer === m ? "selected" : ""}>${m} minutes</option>`).join("");
    return `<div class="row">${field("Port", `<select data-bind="profile.cruise.portId" data-rescore="1"><option value="">Not listed: type it on the right</option>${ports}</select>`)}
        ${field("Port not listed? Type the port or town", `<div class="row"><input type="text" data-bind="profile.cruise.typed" value="${esc(c.typed)}" placeholder="e.g. Saguenay" autocomplete="off" enterkeyhint="go"><button class="btn" data-act="cruiseFind">Find</button></div>`)}</div>
        <div class="row">${field("Port date", `<input type="date" data-bind="profile.cruise.date" data-live="1" value="${esc(cruiseDate())}">`)}
        ${timeSel("Ship arrives", "timebind", "profile.cruise.arrive", c.arrive, { live: true })}
        ${timeSel("Ship leaves", "timebind", "profile.cruise.depart", c.depart, { live: true })}
        ${field("All aboard before departure", `<select data-bind="profile.cruise.buffer" data-live="1">${buf}</select>`)}
        ${field("Cruise line", `<select data-bind="profile.cruise.line" data-live="1">${lines}</select>`)}</div>
        <p class="small muted">Use the times on your ship's daily schedule. Most ships want everyone aboard 30 to 60 minutes before they leave.</p>`;
  }
  function vCruise() {
    const p = st.profile, c = p.cruise;
    return `<h1>Cruise port day</h1>
      <div class="card"><p class="muted">Give your port and the ship's times. The app fits places between getting off the ship and the all-aboard time, three ways: a cruise-line excursion, a private driver or taxi, or a rental car.</p>
        ${cruiseFields(c)}
        <h2>What do you enjoy?</h2>${interestChips(p, false)}</div>
      <div id="cruiseOut" aria-live="polite">${cruiseOut()}</div>`;
  }
  // ---------- cruise cost ----------
  // The Cruise Cost tab: a fare becomes a trip total (RT.cruiseTotal), with a shortlist of
  // sailings kept on this device. The fields save as they are typed and are never rebuilt;
  // only the total, the drive line, and the shortlist under them are drawn again.
  const money2 = n => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const longDate = iso => iso ? `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8)}, ${iso.slice(0, 4)}` : "";
  const portName = id => (RT_PORTS.find(p => p.id === id) || {}).name || "";
  const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const costNights = () => { const n = RT.typedNum(st.profile.cruiseCost.nights); return Number.isInteger(n) && n >= 1 && n <= 180 ? n : null; };
  const costEnd = () => { const c = st.profile.cruiseCost; return c.endPort || c.startPort; };
  // Routed miles count only for the home and the ports they were asked for (lesson L-029).
  const costRouteKey = () => { const c = st.profile.cruiseCost, h = st.profile.home; return c.startPort && h.lat != null && h.lat !== "" ? [(+h.lat).toFixed(4), (+h.lon).toFixed(4), c.startPort, costEnd()].join("|") : ""; };
  const costMiles = () => {
    const c = st.profile.cruiseCost, k = costRouteKey(), r = k && c.route && c.route.key === k ? c.route : {}, out = RT.typedNum(c.miles), back = costEnd() === c.startPort ? out : RT.typedNum(c.milesBack);
    return { milesOut: out ?? r.out ?? null, milesBack: back ?? r.back ?? null };
  };
  // What the traveler set for the whole trip: people, fuel economy, and fuel price.
  const costPeople = () => { const p = st.profile, d = RT.defaultProfile().vehicle; return { party: Math.max(1, Math.round(+p.party) || 1), mpg: +p.vehicle.mpg > 0 ? +p.vehicle.mpg : d.mpg, gas: +p.vehicle.fuelPrice > 0 ? +p.vehicle.fuelPrice : d.fuelPrice }; };
  const portTags = ports => {
    const c = st.profile.cruiseCost, bad = RT.cruiseAvoided(c.avoid, ports), fresh = ports.filter(p => !c.visitedPorts.includes(p)).length;
    return bad.map(p => `<span class="tag avoid">On your avoid list: ${esc(portName(p))}</span>`).join(" ") + (fresh ? ` <span class="tag new">${plural(fresh, "new port")}</span>` : "");
  };
  // One line for the way to the port, by name, and the cost of the other way.
  const WAYS = { park: "Drive your own vehicle and park", rental: "Two one-way rental cars" };
  function wayNote(w, o) {
    const p = RT.has(RT_CRUISE_COSTS.ports, o.startPort) ? RT_CRUISE_COSTS.ports[o.startPort] : null, own = RT.typedNum(o.parkPerDay) != null, L = [];
    if (w.other != null) L.push(`${w.method === "park" ? WAYS.rental : WAYS.park} would cost ${money2(w.other)}.`);
    else L.push(o.startPort !== o.endPort ? "The ports differ, so your own vehicle cannot wait at the pier." : "This port has no parking price here. Type one to compare with driving your own vehicle.");
    L.push(`Drive: ${Math.round(o.milesOut).toLocaleString()} miles there, ${Math.round(o.milesBack).toLocaleString()} miles back.`);
    if (w.rate != null) {
      L.push(`Parking: ${w.days} days at ${money2(w.rate)} a day${own ? " (your price)" : p.flatFee ? ` and a ${money2(p.flatFee)} fee` : ""}.`);
      if (!own) { if ((p.estimateFor || []).includes(o.line)) L.push(`${o.line} sets its own garage price here, so this is an estimate.`); if (p.note) L.push(p.note); L.push(`Read ${longDate(p.read)}: ${p.source}.`); }
    }
    return L.join(" ");
  }
  function costOut() {
    const c = st.profile.cruiseCost, C = RT_CRUISE_COSTS, nights = costNights();
    if (!nights) return `<div class="card"><p>Type the number of nights, from 1 to 180.</p></div>`;
    const o = { line: c.line, startPort: c.startPort, endPort: costEnd(), nights, fare: RT.typedNum(c.fare) || 0, parkPerDay: c.parkPerDay, gratuity: c.gratuity, hotel: c.hotel, ...costMiles(), ...costPeople() };
    const r = RT.cruiseTotal(C, o), done = !r.missing.length, g = RT.has(C.gratuity, c.line) ? C.gratuity[c.line] : null, ownG = RT.typedNum(c.gratuity) != null;
    const row = (label, amount, note = "") => `<li><div class="cost-row"><span>${label}</span><b>${amount}</b></div>${note ? `<p class="small muted">${esc(note)}</p>` : ""}</li>`;
    const gNote = r.rate == null ? "Pick the cruise line, or type its rate." : `${r.included ? "Included in the fare." : `${money2(r.rate)} a person a day, ${plural(nights, "night")}, ${plural(o.party, "traveler")}.`}${ownG ? " Your rate." : `${r.included ? "" : " Lowest stateroom tier."}${g.confirm ? " Confirm with the line." : ""} Read ${longDate(g.read)}: ${g.source}.`}`;
    const cap = RT.cruiseFareCap(c.limits, nights), over = RT.cruiseOverLimit(c.limits, nights, o.fare);
    const notes = [];
    if (o.fare > 0 && cap > 0) notes.push(over ? `<li class="cost-warn"><b>${money(over)} over your ${money(cap)} fare limit.</b></li>` : `<li>Within your ${money(cap)} fare limit.</li>`);
    if (c.date && nights >= 7) notes.push(`<li>${plural(RT.leaveDays(c.date, nights), "leave day")} (cruise dates only; add travel days)</li>`);
    if (o.fare > 0 && !c.taxes) notes.push("<li>Taxes and port fees may be extra: the fare does not include them.</li>");
    const tags = portTags(c.ports);
    return `<div class="card cost-card"><h2>${done ? "Trip total" : "Trip total so far, not final"}</h2>
      <p class="cost-total"><b>${money2(r.total)}</b> <span>${money2(r.perNight)} a night</span></p>
      ${done ? "" : `<p class="note warnline">Not counted yet: <b>${r.missing.join(", ")}</b>.</p>`}
      ${tags ? `<p>${tags}</p>` : ""}
      <ul class="cost-lines">${row("Cruise fare", o.fare > 0 ? money2(o.fare) : "Missing", o.fare > 0 ? "" : "Type the total fare for everyone.")}
      ${row("Gratuities", r.rate == null ? "Missing" : r.included && !ownG ? "Included" : money2(r.gratuities), gNote)}
      ${r.ground ? row(`Way to the port: ${WAYS[r.ground.method]}`, money2(r.ground.amount), wayNote(r.ground, o)) : row("Way to the port", "Missing", "Pick the port, then use the routed miles or type your own.")}
      ${row("Hotel the night before", money2(r.hotel), RT.typedNum(c.hotel) != null ? "Your price." : "A planning price, not a quote. Type the price you find near the port.")}</ul>
      ${notes.length ? `<ul class="cost-notes">${notes.join("")}</ul>` : ""}
      <p class="small muted">Planning values, not quotes: a one-way rental car at ${money(C.rental.perDay)} a day with a ${money(C.rental.dropFee)} drop fee each way and ${C.rental.mpg} miles a gallon, tolls of ${money(C.tollsPerWay)} each way, and a ${money(C.hotelNight)} hotel night. Your own vehicle: ${o.mpg} miles a gallon, fuel at ${money2(o.gas)} (<button class="linkish" data-act="costDetails">change on Plan</button>). Confirm every price before you book.</p></div>`;
  }
  const portOptions = (cur, first) => { const regions = [...new Set(RT_PORTS.map(x => x.region))].sort((a, b) => (b === "US homeport") - (a === "US homeport"));
    return `<option value="">${first}</option>` + regions.map(r => `<optgroup label="${esc(r)}">${RT_PORTS.filter(x => x.region === r).sort((a, b) => a.name.localeCompare(b.name)).map(x => `<option value="${esc(x.id)}" ${cur === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</optgroup>`).join(""); };
  const portChips = g => st.profile.cruiseCost[g].map(id => `<button class="chip" data-act="costPortDel" data-g="${g}" data-k="${esc(id)}" aria-label="Remove ${esc(portName(id))}">${esc(portName(id))} <span aria-hidden="true">&times;</span></button>`).join("");
  const portPicker = (g, label, note) => `<div class="portpick" data-ports="${g}">${field(label, `<select data-portadd="${g}" aria-label="${esc(label)}">${portOptions("", "Add a port")}</select>`)}<p class="small muted">${note}</p><div class="chips">${portChips(g)}</div></div>`;
  function costPortsShow(g) { const box = $(`[data-ports=${g}] .chips`); if (box) box.innerHTML = portChips(g); costRefresh(); }
  function costSite() { const c = st.profile.cruiseCost, g = RT.has(RT_CRUISE_COSTS.gratuity, c.line) ? RT_CRUISE_COSTS.gratuity[c.line] : null;
    return g ? `<a href="${esc(g.site)}" target="_blank" rel="noopener">Open ${esc(c.line)}'s site</a>` : "Pick the cruise line above to get a link to its site."; }
  function vCruiseCost() {
    const c = st.profile.cruiseCost, C = RT_CRUISE_COSTS, now = new Date(), until = `${now.getFullYear() + 3}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    const box = (k, v, attrs = "") => `<input type="number" inputmode="decimal" min="0" step="any" data-cost="${k}" value="${esc(v)}" ${attrs}>`;
    const lines = `<option value="">Not sure or not listed</option>` + Object.keys(C.gratuity).map(l => `<option value="${esc(l)}" ${c.line === l ? "selected" : ""}>${esc(l)}</option>`).join("");
    return `<h1>Cruise cost</h1>
      <div class="card"><p class="muted">Turn a cruise fare into the cost of the whole trip: gratuities, getting to the port, and a hotel the night before.</p>
        <div class="row">${field("Cruise line", `<select data-cost="line">${lines}</select>`)}
        ${field("Leaves from", `<select data-cost="startPort">${portOptions(c.startPort, "Pick a port")}</select>`)}
        ${field("Returns to", `<select data-cost="endPort">${portOptions(c.endPort, "Same port")}</select>`)}</div>
        <div class="row"><div class="grow" data-costdate>${dateSel("Departure date", c.date, until)}</div>
        ${field("Nights (1 to 180)", `<input type="number" inputmode="numeric" min="1" max="180" step="1" data-cost="nights" value="${esc(c.nights)}">`)}
        ${field("Travelers", `<input type="number" inputmode="numeric" min="1" max="9" step="1" data-cost="party" value="${esc(st.profile.party)}">`)}</div>
        <div class="row">${field("Total fare for everyone ($)", box("fare", c.fare))}
        <label class="row cost-tax"><input type="checkbox" data-cost="taxes" ${c.taxes ? "checked" : ""}> Fare includes taxes and port fees</label></div>
        <p class="small muted">Traveling alone? Use the solo fare, not the per-person fare for two sharing.</p>
        <h2>Getting to the port</h2>
        <div class="row">${field("Drive miles each way", box("miles", c.miles, 'placeholder="Routed from home"'))}
        <div class="field" id="costBack" ${costEnd() === c.startPort ? "hidden" : ""}><label>Drive miles back home</label>${box("milesBack", c.milesBack, 'placeholder="Routed to home"')}</div>
        ${field("Port parking a day ($)", box("parkPerDay", c.parkPerDay, 'placeholder="From the table"'))}</div>
        <p class="small" id="costRoute" aria-live="polite">${costRouteText()}</p>
        <div class="row">${field("Gratuity a person a day ($)", box("gratuity", c.gratuity, 'placeholder="From the table"'))}
        ${field("Hotel the night before ($)", box("hotel", c.hotel, `placeholder="${C.hotelNight} (planning price)"`))}</div>
        <p class="small muted">An empty box uses the routed miles, the table, or the planning price. Type 0 if you will not pay for it.</p>
        ${portPicker("ports", "Ports of call", "The ports this cruise visits.")}</div>
      <div id="costOut" aria-live="polite">${costOut()}</div>
      <div class="card"><h2>Keep this sailing</h2><p class="muted">Save it to compare sailings, then add a new fare whenever you check the price. The list stays on this device.</p>
        <div class="row">${field("Name (optional)", `<input type="text" id="costName" maxlength="120" autocomplete="off">`)}<button class="btn" data-act="costSave">Save to my shortlist</button></div></div>
      <div id="costShort">${costShort()}</div>
      <div class="card" id="costChecks"><h2>Other fares to ask about</h2><p class="muted">The line decides who gets these fares; you may not qualify. Type a total you find to compare it.</p>
        <p class="small" id="costSite">${costSite()}</p>
        ${RT.FARE_CHECKS.map(([k, label, note]) => `<div class="farecheck">${field(`${label} ($)`, `<input type="number" inputmode="decimal" min="0" step="any" data-check="${k}" value="${esc(c.checks[k] || "")}">`)}<button class="btn ghost" data-act="costUseFare" data-k="${k}">Use this fare</button><p class="small muted">${note}</p></div>`).join("")}</div>
      <div class="card"><h2>My cruise settings</h2>
        <h3>Fare limits</h3><p class="small muted">A limit is for the fare, not the trip total. 0 means no limit.</p>
        <div class="row">${field("A short cruise is up to (nights)", box("limits.shortNights", c.limits.shortNights))}
        ${field("Most for a short cruise ($)", box("limits.short", c.limits.short))}
        ${field("Most for a longer cruise ($)", box("limits.long", c.limits.long))}</div>
        <h3>Ports</h3>
        ${portPicker("avoid", "Ports to avoid", "A cruise that visits one gets a warning. The list starts empty.")}
        ${portPicker("visitedPorts", "Ports I have visited", "The rest count as new ports.")}</div>`;
  }
  let costAsking = "", costFailed = ""; // the route key being asked for, and the last one that failed
  function costRouteText() {
    const c = st.profile.cruiseCost, k = costRouteKey(), back = costEnd() !== c.startPort;
    if (!c.startPort) return "Pick the port to get the drive miles.";
    if (RT.typedNum(c.miles) != null && (!back || RT.typedNum(c.milesBack) != null)) return "Using the miles you typed.";
    if (!k) return `To get the drive miles, <button class="linkish" data-act="go" data-t="interview">set your home on Plan</button>, or type the miles.`;
    if (c.route && c.route.key === k) return `Routed from ${esc(st.profile.home.label || "home")}: ${Math.round(c.route.out).toLocaleString()} miles there${back ? `, ${Math.round(c.route.back).toLocaleString()} miles back` : ""}.`;
    if (costAsking === k) return "Getting the drive miles&hellip;";
    return costFailed === k ? `Could not get the drive miles. Type the miles, or <button class="linkish" data-act="costRetry">try again</button>.` : "";
  }
  /* Ask the router for the miles, once for each home and pair of ports. The answer is kept
     only if neither changed meanwhile. Typed miles need no request. */
  async function costRoute() {
    const c = st.profile.cruiseCost, k = costRouteKey(), h = st.profile.home, same = costEnd() === c.startPort, show = () => { const el = $("#costRoute"); if (el) el.innerHTML = costRouteText(); };
    if (!k || (c.route && c.route.key === k) || costAsking === k || costFailed === k || (RT.typedNum(c.miles) != null && (same || RT.typedNum(c.milesBack) != null))) { show(); return; }
    const at = id => { const p = RT_PORTS.find(x => x.id === id); return [p.lat, p.lon]; }, home = [+h.lat, +h.lon];
    costAsking = k; show();
    let route = null;
    try { const out = (await AIS.routeOverview(home, at(c.startPort))).miles, back = same ? out : (await AIS.routeOverview(at(costEnd()), home)).miles; route = { key: k, out, back }; } catch (e) { /* offline, or no road: the page asks for typed miles */ }
    if (costAsking === k) costAsking = "";
    if (costRouteKey() !== k) return; // the home or a port changed meanwhile
    if (route) { st.profile.cruiseCost.route = route; costFillMiles(); } else costFailed = k;
    costRefresh();
  }
  // A sailing saved before its miles were known gets them once they are.
  function costFillMiles() {
    const c = st.profile.cruiseCost, m = costMiles(); if (m.milesOut == null || m.milesBack == null) return;
    st.profile.cruiseShortlist.forEach(x => { if ((x.milesOut == null || x.milesBack == null) && x.startPort === c.startPort && x.endPort === costEnd()) Object.assign(x, m); });
  }
  function costRefresh() {
    const put = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };
    put("#costOut", costOut()); costShortShow(); put("#costRoute", costRouteText()); put("#costSite", costSite());
    const back = $("#costBack"); if (back) back.hidden = costEnd() === st.profile.cruiseCost.startPort;
    persist();
  }
  // The shortlist is drawn again without losing a fare being typed in it or an open list of readings.
  function costShortShow() {
    const box = $("#costShort"); if (!box) return;
    const all = q => [...box.querySelectorAll(q)], id = e => e.closest(".sailing") ? e.closest(".sailing").dataset.id : "sailed", f = document.activeElement;
    const typed = all("[data-newfare]").filter(e => e.value).map(e => [e.dataset.newfare, e.value, e.closest(".reading").querySelector("[data-newtaxes]").checked]), open = all("details[open]").map(id), at = f && f.dataset ? f.dataset.newfare : "";
    box.innerHTML = costShort();
    typed.forEach(([k, v, tax]) => { const e = all("[data-newfare]").find(x => x.dataset.newfare === k); if (e) { e.value = v; e.closest(".reading").querySelector("[data-newtaxes]").checked = tax; } });
    all("details").forEach(e => { if (open.includes(id(e))) e.open = true; });
    const back = at && all("[data-newfare]").find(x => x.dataset.newfare === at); if (back) back.focus();
  }
  function costInput(el) {
    const c = st.profile.cruiseCost, k = el.dataset.cost, v = el.type === "checkbox" ? el.checked : el.value;
    if (el.dataset.check) { if (v === "") delete c.checks[el.dataset.check]; else c.checks[el.dataset.check] = v; persist(); return; }
    const old = k === "party" ? st.profile.party : k.startsWith("limits.") ? c.limits[k.slice(7)] : c[k];
    if (String(old) === String(v)) return;
    if (k === "party") st.profile.party = Math.min(9, Math.max(1, Math.round(+v) || 1));
    else if (k.startsWith("limits.")) c.limits[k.slice(7)] = RT.typedNum(v) || 0;
    else c[k] = v;
    costRefresh();
    if (["startPort", "endPort"].includes(k) || (["miles", "milesBack"].includes(k) && v === "")) costRoute();
  }
  function costDatePicked(el) {
    const g = el.closest(".dsel"), m = g.querySelector("[data-dpart=m]"), d = g.querySelector("[data-dpart=d]");
    if (el === m && !m.value) d.value = "";
    clampDay(m, d); st.profile.cruiseCost.date = m.value && d.value ? `${m.value}-${d.value}` : ""; costRefresh();
  }

  // ---- the shortlist ----
  const sailingName = x => x.name || `${x.line ? x.line + ", " : ""}${plural(x.nights, "night")}${x.startPort ? ` from ${portName(x.startPort)}` : ""}`;
  const sailingTotal = x => RT.cruiseTotal(RT_CRUISE_COSTS, { ...x, ...costPeople(), fare: x.readings[x.readings.length - 1].fare });
  function costShort() {
    const all = st.profile.cruiseShortlist.map(x => ({ x, r: sailingTotal(x) })), today = todayIso(), gone = ({ x }) => x.date && x.date < today;
    const rank = (a, b) => (a.r.missing.length > 0) - (b.r.missing.length > 0) || a.r.perNight - b.r.perNight;
    const up = all.filter(s => !gone(s)).sort(rank), past = all.filter(gone).sort((a, b) => b.x.date.localeCompare(a.x.date));
    if (!all.length) return "";
    const card = ({ x, r }, best, sailed) => {
      const last = x.readings[x.readings.length - 1], drop = RT.fareDrop(x.readings), facts = [x.line, x.startPort && (x.endPort && x.endPort !== x.startPort ? `${portName(x.startPort)} to ${portName(x.endPort)}` : portName(x.startPort)), longDate(x.date), plural(x.nights, "night")].filter(Boolean);
      const fares = [...x.readings].reverse().map(q => `<li>${esc(longDate(q.date) || "No date")}: ${money2(q.fare)} ${q.taxes ? "with" : "without"} taxes and port fees</li>`).join("");
      return `<div class="sailing" data-id="${esc(x.id)}"><h3>${esc(sailingName(x))}</h3>${best ? `<p><span class="tag best-night">Lowest a night</span></p>` : ""}
        <p class="small muted">${esc(facts.join(" · "))}</p>
        <p><b>${money2(r.total)}</b>, ${money2(r.perNight)} a night${r.missing.length ? ` <b class="cost-warn">Not final. Missing: ${r.missing.join(", ")}</b>` : ""}</p>
        <p class="small">Fare ${money2(last.fare)} ${last.taxes ? "with taxes and port fees" : "(taxes and port fees may be extra)"}</p>
        ${drop ? `<p class="fare-drop">Down ${money(drop.amount)} from ${money(drop.from)}</p>` : ""}
        ${x.ports.length ? `<p>${portTags(x.ports)}</p>` : ""}
        ${sailed ? "" : `<div class="row reading">${field("New total fare ($)", `<input type="number" inputmode="decimal" min="0" step="any" data-newfare="${esc(x.id)}">`)}<label class="row cost-tax"><input type="checkbox" data-newtaxes="${esc(x.id)}" ${last.taxes ? "checked" : ""}> Includes taxes and port fees</label><button class="btn" data-act="costReading" data-id="${esc(x.id)}">Add today's fare</button></div>`}
        <details class="more"><summary>${plural(x.readings.length, "fare reading")}</summary><ul class="small">${fares}</ul></details>
        <button class="btn small warn" data-act="costRemove" data-id="${esc(x.id)}">Remove</button></div>`;
    };
    return `<div class="card" id="costList"><h2>My shortlist</h2>${up.length ? `<p class="small muted">Lowest total a night first, for ${plural(costPeople().party, "traveler")}. Fares with and without taxes are not alike: check before you compare.</p>${up.map((s, i) => card(s, i === 0 && !s.r.missing.length && up.length > 1)).join("")}` : `<p class="muted">No upcoming sailings saved.</p>`}</div>
      ${past.length ? `<div class="card" id="costSailed"><details class="more"><summary>Sailed (${past.length})</summary>${past.map(s => card(s, false, true)).join("")}</details></div>` : ""}`;
  }
  function costSave() {
    const c = st.profile.cruiseCost, fare = RT.typedNum(c.fare), nights = costNights(), name = $("#costName");
    if (!(fare > 0)) { toast("Type the total fare first"); return; }
    if (!nights) { toast("Type the number of nights, from 1 to 180"); return; }
    st.profile.cruiseShortlist.push(RT.newSailing({ name: name ? name.value.trim() : "", line: c.line, startPort: c.startPort, endPort: costEnd(), date: c.date, nights, readings: [{ date: todayIso(), fare, taxes: c.taxes }],
      ports: [...c.ports], ...costMiles(), parkPerDay: c.parkPerDay, gratuity: c.gratuity, hotel: c.hotel }));
    if (name) name.value = ""; costRefresh(); toast("Saved to your shortlist");
  }
  function costReading(el) {
    const x = st.profile.cruiseShortlist.find(s => s.id === el.dataset.id), box = el.closest(".sailing"); if (!x || !box) return;
    const fare = RT.typedNum(box.querySelector("[data-newfare]").value); if (!(fare > 0)) { toast("Type the new fare first"); return; }
    x.readings.push({ date: todayIso(), fare, taxes: box.querySelector("[data-newtaxes]").checked }); box.querySelector("[data-newfare]").value = ""; costRefresh(); toast("Fare added");
  }

  let cruiseLooking = null; // the text being looked up, so a second Enter or Find does not ask again
  // After a port search, the pages that hold the ship's time boxes update only the port
  // list and the plan, so a time being set while the map answers is never rebuilt.
  function cruiseRedraw() {
    if (st.tab === "cruise" || st.tab === "interview") {
      const s = $("#view [data-bind='profile.cruise.portId']"); if (s) s.value = st.profile.cruise.portId || "";
      const o = $("#cruiseOut"); if (o) o.innerHTML = cruiseOut();
      st.recs = []; persist();
    } else if (st.tab === "destinations") render(); else persist();
  }
  async function cruiseFind() {
    const c = st.profile.cruise, f = $("[data-bind='profile.cruise.typed']"); if (f) c.typed = f.value;
    const q = (c.typed || "").trim();
    if (!q) { toast("Type a port or town first"); return; }
    if (cruiseLooking === q) return;
    // The list is checked first (it needs no network), so a text looked up before the list knew its spelling still finds the port.
    const listed = RT.matchPort(q, RT_PORTS);
    if (listed) { c.portId = listed.id; c.place = null; toast(`${listed.name} is on the port list`); cruiseRedraw(); return; }
    if (c.place && c.place.q === q && (c.place.listed ? c.place.listed === c.portId : !c.portId && !c.place.failed)) return; // already looked up: Nominatim is asked once per text
    c.portId = ""; c.place = null; toast(`Looking up ${q}…`);
    let r = null, failed = false;
    cruiseLooking = q;
    try { r = (await RT.services.geocode(q, true))[0]; } catch (e) { failed = true; } finally { cruiseLooking = null; }
    if ((c.typed || "").trim() !== q || c.portId) return; // changed while the map answered: ignore this answer
    // The map found a listed port under another spelling ("Georgetown, Cayman Islands"): use the listed port.
    const near = r && RT.nearListedPort(r, RT_PORTS);
    if (near) { c.portId = near.id; c.place = { q, listed: near.id }; toast(`Using ${near.name}, the listed port nearby`); cruiseRedraw(); return; }
    if (r) { const ab = r.state && RT_STATE_BY_NAME[r.state.toLowerCase()]; c.place = { q, label: [r.label.split(",")[0].trim(), ab ? ab.abbr : (r.state || r.country)].filter(Boolean).join(", "), lat: r.lat, lon: r.lon, abbr: ab ? ab.abbr : "", cc: r.cc || "" }; }
    else { c.place = { q, missing: true, failed }; toast(failed ? `Could not look up ${q} right now. Check the connection and try again.` : `Could not find ${q}. Check the spelling, or pick a port from the list.`); }
    cruiseRedraw();
  }

  // ---------- interview ----------
  const chip = (act, k, label, on, extra = "") => `<button class="chip" data-act="${act}" data-k="${k}" aria-pressed="${on}" ${extra}>${icon(k)}${label}</button>`;
  // The fishing license note sits right under the group that holds the Fishing chip.
  const interestChips = (p, fish = true) => RT.INTEREST_GROUPS.map(([g, list]) => `<div class="chip-group"><h3 class="chip-head">${esc(g)}</h3><div class="chips">${list.map(([k, l]) => chip("interest", k, l, p.interests.includes(k))).join("")}</div>${fish && list.some(i => i[0] === "fishing") ? `<div id="fishPlan" aria-live="polite">${fishPlan(p)}</div>` : ""}</div>`).join("");
  // Where to: a state narrows the ranking; a town, when the traveler knows it, goes first.
  const cityOptions = state => [...new Set(RT_CATALOG.filter(d => !state || d.states.includes(state)).map(d => d.base[0]))].sort().map(c => `<option value="${esc(c)}"></option>`).join("");
  function whereTo(p, id) {
    const stName = p.destState ? (RT_STATE_BY_ABBR[p.destState] || {}).name || p.destState : "";
    const lab = (f, text, inner) => `<div class="field"><label for="${id}-${f}">${text}</label>${inner}</div>`;
    return `<div class="row where" role="group" aria-label="Where to">${lab("state", "Where to", `<select id="${id}-state" data-bind="profile.destState" data-where="1"><option value="">Anywhere within reach</option><option value="@cruise" ${p.cruise.on ? "selected" : ""}>Cruise port (one day ashore)</option>${RT_STATES.map(s => `<option value="${s.abbr}" ${!p.cruise.on && p.destState === s.abbr ? "selected" : ""}>${s.name}</option>`).join("")}</select>`)}
      ${p.cruise.on ? "</div>" : ""}${p.cruise.on ? "" : lab("city", "City (optional)", `<input type="text" id="${id}-city" list="${id}" data-bind="profile.destCity" data-city="1" value="${esc(p.destCity || "")}" placeholder="${stName ? `Any city in ${esc(stName)}` : "Any city, e.g. Gatlinburg"}" autocomplete="off" enterkeyhint="go" aria-describedby="${id}-help"><datalist id="${id}">${cityOptions(p.destState)}</datalist>`)}${p.cruise.on ? "" : `</div>
      <p class="small muted" id="${id}-help">Know the town? Type it, and that trip comes first. Leave it blank to see the best cities for your interests.</p>`}`;
  }
  function vInterview() {
    const p = st.profile, pace = p.rules.pace || "balanced", comfort = p.lodging.comfort || "mid";
    const homeLine = p.home.lat != null ? `<p class="small ok">Starting from <b>${esc(p.home.label)}</b>. <button class="btn small ghost" data-act="homeClear">Change</button></p>` : `<p class="small muted">Your town sets the drive time to every destination.</p>`;
    const home = p.home.lat != null ? homeLine : `<div class="row"><input type="text" id="homeQ" value="${esc(p.home.label)}" placeholder="Town or address, e.g. Knoxville, TN" aria-label="Home town or address"><button class="btn" data-act="homeSearch">Find</button><button class="btn ghost" data-act="locateMe">Use my location</button></div><div id="homeResults"></div>${homeLine}`;
    const presetRow = (title, table, act, cur) => `<div class="field"><label>${title}</label><div class="chips">${Object.entries(table).map(([k, v]) => `<button class="chip preset" data-act="${act}" data-k="${k}" aria-pressed="${k === cur}"><b>${v.label}</b><span class="small">${v.blurb}</span></button>`).join("")}</div></div>`;
    const details = `<details class="more" ${st.details ? "open" : ""} data-details="1"><summary>Adjust the details (optional)</summary>
      <p class="small muted">Everything here is already filled in with sensible values. Change only what is different for you.</p>
      ${presetRow("Pace", RT.PACE, "pace", pace)}
      ${presetRow("Comfort and budget", RT.COMFORT, "comfort", comfort)}
      <h3>Travelers</h3>
      <div class="row">${field("Your first name (optional)", `<input type="text" data-bind="profile.traveler" value="${esc(p.traveler)}">`)}
      ${field("People in the vehicle", num("profile.party", p.party, 'min="1" max="9"'))}
      ${field("Longest walk at one stop (miles)", num("profile.rules.walkMiles", p.rules.walkMiles, 'min="0" step="0.5"'))}</div>
      <label class="row"><input type="checkbox" data-bind="profile.flyOk" ${p.flyOk ? "checked" : ""}> Include fly-and-drive trips (Alaska, Hawaii)</label>
      <h3>Driving</h3>
      <div class="row">${field("Most driving hours per day", num("profile.rules.maxDriveHours", p.rules.maxDriveHours, 'min="1" max="14" step="0.5"'))}
      ${timeSel("Usual start time", "timebind", "profile.rules.startTime", p.rules.startTime)}
      ${field("Stops per day", num("profile.rules.stopsPerDay", p.rules.stopsPerDay, 'min="1" max="8"'))}</div>
      <div class="row">${field("Vehicle fuel economy (MPG)", num("profile.vehicle.mpg", p.vehicle.mpg, 'min="5" max="80"'))}
      ${field("Fuel price ($ per gallon)", num("profile.vehicle.fuelPrice", p.vehicle.fuelPrice, 'min="1" step="0.05"'))}
      ${field("Vehicle height in inches (0 to skip)", num("profile.vehicle.heightIn", p.vehicle.heightIn, 'min="0" max="200"'))}</div>
      <label class="row"><input type="checkbox" data-bind="profile.rules.arriveBeforeSunset" ${p.rules.arriveBeforeSunset ? "checked" : ""}> Warn me when I would reach the hotel after sunset</label>
      <h3>Lodging and dining</h3>
      <div class="row">${field("Hotel brand", `<select data-bind="profile.lodging.brand">${RT.BRANDS.map(b => `<option ${b === p.lodging.brand ? "selected" : ""}>${b}</option>`).join("")}</select>`)}
      ${field("Nightly rate, low ($)", num("profile.lodging.nightlyLow", p.lodging.nightlyLow, 'min="0"'))}
      ${field("Nightly rate, high ($)", num("profile.lodging.nightlyHigh", p.lodging.nightlyHigh, 'min="0"'))}</div>
      <div class="row">${timeSel("Preferred check-in time", "timebind", "profile.rules.checkinTarget", p.rules.checkinTarget)}
      ${field("Check-in tolerance (minutes)", num("profile.rules.checkinWindow", p.rules.checkinWindow, 'min="0"'))}
      ${field("Diet", `<select data-bind="profile.dining.diet">${DIETS.map(d => `<option ${d === p.dining.diet ? "selected" : ""}>${d}</option>`).join("")}</select>`)}</div>
      <div class="row">${field("Upscale dinners per trip", num("profile.dining.upscaleDinners", p.dining.upscaleDinners, 'min="0"'))}
      ${field("Lunch limit ($)", num("profile.dining.lunchCap", p.dining.lunchCap, 'min="0"'))}
      ${field("Food per day ($)", num("profile.dining.foodPerDay", p.dining.foodPerDay, 'min="0"'))}
      ${field("Trip budget cap, all-in ($)", num("profile.rules.budgetCap", p.rules.budgetCap, 'min="0" step="50"'))}</div>
    </details>`;
    if (p.cruise.on) return `${hero()}<div class="card">
      <h2>Where to?</h2>${whereTo(p, "cityList")}
      <h2>Your port and the ship's times</h2>${cruiseFields(p.cruise)}
      <h2>What do you enjoy?</h2><p class="small muted">Three are picked already. Tap to change; more picks sharpen the plans.</p>
      ${interestChips(p, false)}
      ${details}
      <p class="small muted" style="margin:14px 0 0">When you are ready, tap <b>Next: Show me port plans</b> below. Places are fitted between getting off the ship and all aboard, three ways: a cruise excursion, a private driver, or a rental car.</p></div>`;
    return `${hero()}<div class="card">
      <h2>Where are you starting from?</h2>${home}
      <h2>When, where, and for how long?</h2>
      <div class="row">${field("Leaving on", `<input type="date" data-bind="startDate" value="${esc(st.startDate)}">`)}
      ${field("Nights away", num("nights", st.nights, 'min="1" max="21"'))}</div>
      ${whereTo(p, "cityList")}
      <h2>What do you enjoy?</h2><p class="small muted">Three are picked already. Tap to change; more picks sharpen the ranking.</p>
      ${interestChips(p)}
      ${details}
      <p class="small muted" style="margin:14px 0 0">When you are ready, tap <b>Next: Show me trips</b> below. Trips are ranked for your interests, the season, and the drive from home.</p></div>`;
  }

  function statesGrid(editable) {
    const planned = new Set(st.trip ? st.trip.states || [] : []), v = new Set(st.profile.visited);
    return `<div class="states">${RT_STATES.map(s => `<button class="state ${v.has(s.abbr) ? "visited" : ""} ${planned.has(s.abbr) && !v.has(s.abbr) ? "planned" : ""}" ${editable ? `data-act="toggleState" data-s="${s.abbr}"` : ""} aria-pressed="${v.has(s.abbr)}">${s.abbr} <span class="small">${s.name}</span></button>`).join("")}</div>`;
  }

  // ---------- destinations ----------
  function vDestinations() {
    if (st.profile.cruise.on) return vPortPlans();
    const p = st.profile, state = p.destState || "";
    if (!st.recs.length) st.recs = RT.rankWithPick(p, RT_CATALOG, st.month || +st.startDate.slice(5, 7), +st.nights, state, pickDest());
    const ai = AIS.aiReady(p), stName = state ? (RT_STATE_BY_ABBR[state] || {}).name || state : "";
    const pick = st.recs[0] && st.recs[0].pick ? st.recs[0] : null, best = pick ? 1 : 0;
    const shown = state ? st.recs : st.recs.slice(0, 12 + best);
    const missing = p.destPlace && p.destPlace.missing ? p.destPlace.q : "";
    const places = r => { const list = r.stopsRanked.slice(0, 10).map(s => s.hits ? `<b>${esc(s.name)}</b>` : esc(s.name)).join(" · "); return r.stopsRanked.length > 10 ? `${list} · and ${r.stopsRanked.length - 10} more` : list; };
    const card = (r, i) => `<div class="card dest ${r.pick ? "pick" : i === best ? "best" : ""} ${r.near ? "near" : ""}" data-act="build" data-i="${i}" role="button" tabindex="0" aria-label="Build ${esc(r.dest.name)}">
        <div class="dest-art">${scene(r.dest)}${r.pick ? `<span class="rank pin" title="Your city">${icon("pin")}</span><span class="best-tag">Your city</span>` : `<span class="rank" title="Rank ${r.rank}">#${r.rank}</span>${i === best ? `<span class="best-tag">Best match</span>` : ""}`}</div>
        <div class="row" style="justify-content:space-between"><strong class="dest-name">${esc(r.dest.name)}</strong><span class="fit ${r.label.replace(/\s.*/, "")}">${r.label}</span></div>
        <div class="small muted">${r.near ? `<span class="tag near">Near ${esc(RT.stateName(r.near))}</span> ` : ""}Stay in <b>${esc(r.city)}</b> · ${esc(r.dest.states.join(", "))} · best ${r.dest.months.map(m => MONTHS[m - 1]).join(" ")}</div>
        <ul class="small">${r.reasons.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
        ${r.stopsRanked.length ? `<div class="small"><span class="muted">Places, best matches first:</span> ${places(r)}</div>` : ""}
        ${r.stopsRanked.some(s => s.tags.includes("fishing")) ? fishLine(r.dest.states) : ""}
        ${experiencesList(r.dest.experiences)}
        <div class="row" style="margin-top:8px"><button class="btn small" data-act="build" data-i="${i}">Build this trip</button>${ai ? `<button class="btn small ghost" data-act="buildAI" data-i="${i}">Build with AI</button>` : ""}</div></div>`;
    const title = pick ? `${esc(pick.dest.name)} first, then ${state ? `${esc(stName)} ranked for you` : "more ideas ranked for you"}` : state ? `${esc(stName)}: cities ranked for you` : "Recommended trips";
    const lead = pick ? `Your city is first. ${state ? `Below it, every other catalog trip that includes ${esc(stName)}` : "Below it, other trips"}, ranked by your interests, the season, and the drive from home.` : state ? `Every catalog trip that includes ${esc(stName)}, ranked by your interests, the season, and the drive from home. #1 is the best fit. A trip that crosses the state line may stay in a neighboring state.` : "Ranked for your interests, the season, new states, and the drive from home. Tap a trip to build it.";
    const nNear = shown.filter(r => r.near).length, nOwn = shown.filter(r => !r.near && r.dest.states.includes(state)).length;
    const nearLine = nNear ? `<p class="small note">${esc(stName)} has ${nOwn === 1 ? "only 1 catalog trip" : `only ${nOwn} catalog trips`}, so the ${nNear} nearest trips in other states follow, marked <b>Near ${esc(stName)}</b>.</p>` : "";
    return `<div class="pagehead">${icon("route", "ico big")}<h1>${title}</h1></div>
      <p class="muted">${lead} <button class="btn small ghost" data-act="startOver">Change my answers</button></p>${nearLine}
      ${missing ? `<p class="note warnline">Could not find <b>${esc(missing)}</b> on the map. Check the spelling, add the state (for example ${esc(missing)}, ${esc(state || "TN")}), or leave City blank.</p>` : ""}
      <div class="noprint" style="margin-bottom:10px">${whereTo(p, "cityList2")}
      <div class="row">${field("Month to rank for", `<select data-bind="month" data-rescore="1"><option value="">Trip month</option>${MONTHS.map((m, i) => `<option value="${i + 1}" ${st.month == i + 1 ? "selected" : ""}>${m}</option>`).join("")}</select>`)}
      <button class="btn" data-act="uqOpen">Make my trip unique</button>
      ${ai ? `<button class="btn ghost" data-act="aiOpen">Ask AI for a custom trip</button>` : ""}</div></div>
      ${uqPanel("plan")}
      <details class="more"><summary>Your interests and states visited</summary>
        <p class="small muted">Tap to change. New states rank higher.</p>
        ${interestChips(p)}
        ${statesGrid(true)}</details>
      ${shown.length ? `<div class="grid">${shown.map(card).join("")}</div>` : `<div class="card"><p>No catalog city in ${esc(stName)} yet. Type a town in City, pick "Anywhere within reach", or add one (see docs/CATALOG.md in the project).</p></div>`}
      ${!ai ? `<p class="small muted">Optional: AI-written itineraries and unique-trip ideas need your own API key from Claude, ChatGPT, Gemini, or Grok. <button class="btn small ghost" data-act="go" data-t="settings">Set it up in Settings</button></p>` : ""}`;
  }
  // Step 2 when Where to is "Cruise port": the three port-day plans side by side.
  function vPortPlans() {
    const p = st.profile, port = cruisePort();
    return `<div class="pagehead">${icon("route", "ico big")}<h1>${port ? `Port plans: ${esc(port.name)}` : "Port plans"}</h1></div>
      <p class="muted">Three ways to spend the day ashore, fitted to your interests and the ship's times. Pick one to build the itinerary. <button class="btn small ghost" data-act="startOver">Change my answers</button></p>
      <details class="more noprint"><summary>Your interests</summary><p class="small muted">Tap to change; the plans update.</p>${interestChips(p, false)}</details>
      <div id="cruiseOut" aria-live="polite">${cruiseOut()}</div>`;
  }
  // The traveler's own pick from the City field: a catalog trip, a looked-up town, or
  // none. A saved pick counts only while City and Where to still say what it was for.
  const cityNow = () => (st.profile.destCity || "").trim();
  const pickFresh = () => { const d = st.profile.destPlace; return !!d && d.q === cityNow() && (d.st || "") === (st.profile.destState || ""); };
  function pickDest() {
    const d = st.profile.destPlace; if (!pickFresh() || d.missing) return null;
    if (d.id) return RT_CATALOG.find(x => x.id === d.id) || null;
    return d.lat != null ? RT.cityDestination({ label: String(d.label || d.q), lat: +d.lat, lon: +d.lon, abbr: RT_STATE_BY_ABBR[d.abbr] ? d.abbr : "" }, RT_CATALOG) : null;
  }
  // Turn the City text into a pick. Catalog towns need no network; any other town is
  // looked up once (OpenStreetMap) and remembered with the profile. One lookup runs at
  // a time, and a result is dropped if City or Where to changed while it ran.
  let resolving = null;
  function resolveCity() {
    if (resolving) return resolving;
    resolving = (async () => {
      const p = st.profile;
      for (let guard = 0; guard < 3 && !pickFresh(); guard++) {
        const q = cityNow(), state = p.destState || "";
        if (!q) { p.destPlace = null; break; }
        const hit = RT.matchCatalogCity(q, RT_CATALOG, state);
        if (hit) { p.destPlace = { q, st: state, id: hit.id }; break; }
        const stName = state ? (RT_STATE_BY_ABBR[state] || {}).name || "" : "";
        const query = q.includes(",") || !stName || RT.splitTown(q)[1] ? q : `${q}, ${stName}`;
        toast(`Looking up ${q}…`);
        let place = null, failed = false;
        try {
          let r = (await RT.services.geocode(query))[0];
          if (!r && query !== q) r = (await RT.services.geocode(q))[0];
          if (r) { const ab = r.state && RT_STATE_BY_NAME[r.state.toLowerCase()]; place = { q, st: state, label: [r.label.split(",")[0].trim(), ab ? ab.abbr : r.state].filter(Boolean).join(", "), lat: r.lat, lon: r.lon, abbr: ab ? ab.abbr : "" }; }
        } catch (e) { failed = true; }
        if (cityNow() !== q || (p.destState || "") !== state) continue; // the traveler changed it meanwhile: look up the new text
        if (failed) { p.destPlace = null; toast(`Could not look up ${q} right now (offline?). Showing the best cities instead.`); break; }
        p.destPlace = place || { q, st: state, missing: true };
        toast(place ? `Found ${place.label}` : `Could not find ${q}. Check the spelling, or leave City blank.`);
      }
      st.recs = [];
    })().finally(() => { resolving = null; });
    return resolving;
  }
  const needsCity = () => !!cityNow() && !pickFresh();

  // ---------- trip editor ----------
  const dateText = iso => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  /* The stop check under each place: what the traveler found, a link to look it up, and the
     buttons that record it. The app never looks for itself. */
  function stopCheck(s, di, si) {
    if (!RT.isPlace(s, si) || (di > 0 && si === 0)) return "";
    const own = /^https?:\/\//i.test(s.booking_url || ""), url = own ? s.booking_url : `https://www.google.com/search?q=${encodeURIComponent(`${s.name} ${s.address} official site hours`)}`;
    const fresh = RT.isFresh(st.trip, s), at = `data-d="${di}" data-s="${si}"`;
    const tag = s.status === "closed" ? `<span class="tag bad">closed that day</span>` : s.status ? `<span class="tag ${fresh ? "good" : ""}">${fresh ? "confirmed open" : "check again: confirmed"} ${dateText(s.checked)}</span>` : "";
    return `${tag}<a class="stopcheck noprint" href="${esc(url)}" target="_blank" rel="noopener">${own ? "Check its page" : "Look up its hours"}</a>
      ${s.status && fresh ? "" : `<button class="btn small ghost noprint" data-act="stopOpen" ${at}>Confirm open</button>`}${s.status ? `<button class="btn small ghost noprint" data-act="stopReset" ${at}>Undo</button>` : `<button class="btn small ghost noprint" data-act="stopClosed" ${at}>Closed</button>`}`;
  }
  // The detour points on the way to a stop, in its editor.
  const viaBox = (s, di, si) => si === 0 ? "" : `<div class="viabox"><b class="small">Go this way</b><p class="small muted">Add a point to drive through on the way to this stop, for example around a closed road. The driving links and drive times pass it.</p>
      ${(s.via || []).map((v, k) => `<div class="row small"><span class="grow">${k + 1}. ${esc(v.name)}</span><button class="btn small warn" data-act="delVia" data-d="${di}" data-s="${si}" data-n="${k}">Remove</button></div>`).join("")}
      <div class="row"><input type="text" id="via-${di}-${si}" placeholder="Road, town, or place" aria-label="Go this way: road, town, or place"><button class="btn small" data-act="addVia" data-d="${di}" data-s="${si}">Search</button></div><div id="viares-${di}-${si}"></div></div>`;
  // Road notes for a day: what the traveler read about a road, where, and when.
  function roadBox(d, di) {
    const list = d.road_notes || [], open = st.open.has(`road-${di}`), when = iso => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const btn = (act, k, label, cls = "ghost") => `<button class="btn small ${cls}" data-act="${act}" data-d="${di}" data-n="${k}">${label}</button>`;
    return `${list.map((n, k) => `<div class="roadnote small"><div><span class="tag ${n.status === "closed" ? "bad" : "good"}">${n.status}</span> <b>${esc(n.road)}</b> <span class="muted">checked ${when(n.checked)}</span>${n.source ? ` <a href="${esc(n.source)}" target="_blank" rel="noopener">source</a>` : ""}</div>
        <div class="row noprint">${btn("roadFresh", k, "Checked now")}${btn("roadFlip", k, n.status === "closed" ? "Mark open" : "Mark closed")}${btn("roadDel", k, "Remove", "warn")}</div></div>`).join("")}
      <div class="noprint" style="margin-top:8px"><button class="btn small ghost" data-act="roadOpen" data-d="${di}" aria-expanded="${open}">${open ? "Close road note" : "Add a road note"}</button>
      ${open ? `<div class="row roadform">${field("Road", `<input type="text" id="road-${di}" aria-label="Road" placeholder="US 441 at Newfound Gap">`)}${field("Now", `<select id="roadst-${di}" aria-label="Open or closed"><option value="open">Open</option><option value="closed">Closed</option></select>`)}${field("Source link (optional)", `<input type="url" id="roadsrc-${di}" aria-label="Source link" placeholder="https://">`)}<button class="btn small" data-act="roadAdd" data-d="${di}">Save road note</button></div>
        <p class="small muted">State road pages are under <b>Weather &amp; Roads</b>. The app does not read closures itself.</p>` : ""}</div>`;
  }
  const stopLine = (s, di, si, n, shown, leg) => {
    const k = `${di}-${si}`, open = st.open.has(k);
    const when = s.arrive && s.depart ? `${U.hm12(s.arrive)} to ${U.hm12(s.depart)}` : s.arrive ? `arrive ${U.hm12(s.arrive)}` : s.depart ? `leave ${U.hm12(s.depart)}` : "";
    const editor = `<div class="edit">
            <input class="wide" type="text" data-tripbind="days.${di}.stops.${si}.name" value="${esc(s.name)}" aria-label="Stop name">
            <input class="wide" type="text" data-tripbind="days.${di}.stops.${si}.address" value="${esc(s.address)}" aria-label="Address">
            ${timeSel("Arrive", "timetrip", `days.${di}.stops.${si}.arrive`, s.arrive, { optional: true })}
            ${timeSel("Depart", "timetrip", `days.${di}.stops.${si}.depart`, s.depart, { optional: true })}
            ${timeSel("Timed entry", "timetrip", `days.${di}.stops.${si}.timed_entry`, s.timed_entry, { optional: true })}
            ${RT.isPlace(s, si) ? [["Opens that day", "opens"], ["Closes that day", "closes"], ["Last entry that day", "last_entry"]].map(([l, k]) => timeSel(l, "timetrip", `days.${di}.stops.${si}.${k}`, s[k], { optional: true })).join("") : ""}
            ${field("Booking link", `<input type="url" data-tripbind="days.${di}.stops.${si}.booking_url" value="${esc(s.booking_url)}">`)}
          </div>
          <div class="row small"><label><input type="checkbox" data-tripbind="days.${di}.stops.${si}.checkin" ${s.checkin ? "checked" : ""}> Hotel check-in</label>
            <label><input type="checkbox" data-fuel="${di}.${si}" ${RT.isFuel(s) ? "checked" : ""}> Fill up here</label>
            <span class="muted">${s.lat != null && s.lat !== "" ? `${(+s.lat).toFixed(4)}, ${(+s.lon).toFixed(4)}` : "no coordinates"}</span>
            <button class="btn small ghost" data-act="locate" data-d="${di}" data-s="${si}">Find location</button>
            <button class="btn small ghost" data-act="up" data-d="${di}" data-s="${si}" aria-label="Move up">↑</button>
            <button class="btn small ghost" data-act="down" data-d="${di}" data-s="${si}" aria-label="Move down">↓</button>
            <button class="btn small warn" data-act="del" data-d="${di}" data-s="${si}">Remove</button></div><div id="loc-${di}-${si}"></div>${viaBox(s, di, si)}`;
    return `<div class="stop ${open ? "open" : ""}"><div class="num">${shown ? n : "↺"}</div><div>
          <div class="row line"><div class="grow"><b>${esc(s.name)}</b>${s.ai ? ` ${aiTag(s.aiBy)}` : ""}${s.checkin ? ` <span class="tag">check-in</span>` : ""}${RT.isFuel(s) ? ` <span class="tag">fuel</span>` : ""}${s.timed_entry ? ` <span class="tag">entry ${U.hm12(s.timed_entry)}</span>` : ""}<span class="small muted"> ${when}</span>
            <div class="small muted">${esc(s.address)}${leg}</div>
            ${si > 0 && (s.via || []).length ? `<div class="small">Go this way: ${s.via.map(v => esc(v.name)).join(", then ")}</div>` : ""}
            ${/^fuel$/i.test(s.type || "") && s.lat != null && s.lat !== "" ? `<a class="small" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`gas stations near ${s.lat},${s.lon}`)}" target="_blank" rel="noopener">Find gas stations near this point</a>` : ""}</div>
            <button class="btn small ghost" data-act="toggleStop" data-d="${di}" data-s="${si}" aria-expanded="${open}">${open ? "Done" : "Edit"}</button></div>
          <div class="stopchk row small" id="chk-${k}">${stopCheck(s, di, si)}</div>
          ${s.notes ? `<div class="small note">${esc(s.notes)}</div>` : ""}
          ${open ? editor : ""}</div></div>`;
  };
  // The trip's own catalog trip, the trips a town trip draws from, and any day trips.
  const tripExpIds = t => RT.tripExpIds(t, RT_CATALOG);
  // Experiences: the trip's own catalog ones, then the traveler's picks from Make my
  // trip unique (marked "your pick"), with any picks that could not join the trip.
  const tripExpItems = t => { const own = tripExpIds(t).flatMap(id => { const d = RT_CATALOG.find(x => x.id === id); return d && d.experiences ? d.experiences.map(e => ({ text: e, near: d.base[0] })) : []; });
    const seen = new Set(own.map(x => x.text)); return own.concat((t.uniqueAdds || []).filter(x => !seen.has(x.text)).map(x => ({ ...x, mine: true }))); };
  function tripExperiences(t) {
    const items = tripExpItems(t), left = t.leftOut || [];
    if (!items.length && !left.length) return "";
    return `<div class="card exp-card"><h2 style="margin-top:0">Unique experiences on this trip</h2>${items.length ? `<ul class="exp-links">${items.map(x => `<li>${esc(x.text)}${x.mine ? ` <span class="tag">your pick</span>` : ""} <a class="small" href="${esc(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(x.text.replace(/\s*\(.*\)$/, "") + " near " + x.near)}`)}" target="_blank" rel="noopener">find it on the map</a></li>`).join("")}</ul><p class="small muted">Seasons, tickets, and reservations change: confirm dates and booking before you go.</p>` : ""}
      ${left.length ? `<p class="small note warnline">Picks not in the itinerary: ${left.map(x => `<b>${esc(x.name)}</b> (${esc(x.why)})`).join("; ")}. </p><div class="row"><button class="btn ghost" data-act="leftOk">Got it</button></div>` : ""}</div>`;
  }
  // Recommended for your interests: 5 to 8 places, pick any, choose a day, add them.
  // Show other places swaps every unpicked place for ones not shown yet.
  function recState() { const t = st.trip; if (!st.rec || st.rec.trip !== t) st.rec = { trip: t, picked: new Map(), seen: new Set(), shown: null, size: 0 }; return st.rec; }
  function recView() {
    const t = st.trip, r = recState(), pool = RT.recommendPool(t, RT_CATALOG, st.profile), by = new Map(pool.map(c => [c.name, c]));
    [...r.picked.keys()].forEach(n => { if (!by.has(n)) r.picked.delete(n); });
    if (!r.size) r.size = RT.recommendSize(pool);
    if (!r.shown || r.shown.some(n => !by.has(n))) r.shown = RT.recommendNext(pool, new Set(r.picked.keys()), r.seen, r.size).list.map(c => c.name);
    return { pool, list: r.shown.map(n => by.get(n)).filter(Boolean) };
  }
  function recCard() {
    const t = st.trip; if (!t || t.cruise) return "";
    const { list } = recView(), r = st.rec, n = r.picked.size, where = t.base ? t.base.addr : "your stops";
    if (!list.length) return `<div class="card noprint" id="recs"><h2 style="margin-top:0">Recommended for your interests</h2><p class="small muted">No more catalog places within reach of ${esc(where)}. <button class="btn small ghost" data-act="uqOpen">Make my trip unique</button> can suggest more.</p></div>`;
    const row = c => { const on = r.picked.has(c.name), day = on ? r.picked.get(c.name) : RT.bestDayFor(t);
      const fit = c.hits.length ? `Matches: ${c.hits.map(RT.interestName).join(", ")}` : "Not one of your interests: one of the closest other places";
      const dist = c.hours < 1 ? `about ${Math.max(5, Math.round(c.hours * 12) * 5)} minutes away` : `about ${c.hours.toFixed(1)} hours away`;
      return `<div class="rec ${on ? "picked" : ""}"><div class="grow"><b class="rec-name">${esc(c.name)}</b> <span class="small muted">${dist}${c.beyond ? ", beyond a day trip" : ""}</span>
        <div class="small">${esc(fit)}</div><div class="small muted">${esc(c.address)}</div></div>
        <div class="row rec-act">${on ? `<label class="small">Day <select data-recday="${esc(c.name)}" aria-label="Day for ${esc(c.name)}">${t.days.map((d, i) => `<option value="${i}" ${i === day ? "selected" : ""}>Day ${i + 1}, ${U.dayLabel(d.date)}</option>`).join("")}</select></label>` : ""}
        <button class="btn ${on ? "" : "ghost"}" data-act="recPick" data-n="${esc(c.name)}" aria-pressed="${on}">${on ? "Picked" : "Pick"}</button></div></div>`; };
    return `<div class="card noprint" id="recs"><h2 style="margin-top:0">Recommended for your interests</h2>
      <p class="small muted">Places within a day trip of ${esc(where)} that this trip does not have yet, best matches first. Tap <b>Pick</b> on the ones you want and choose a day.</p>
      ${list.map(row).join("")}
      <div class="row" style="margin-top:8px"><button class="btn" data-act="recAddPicked" ${n ? "" : "disabled"}>Add my picks to the trip${n ? ` (${n})` : ""}</button><button class="btn ghost" data-act="recMore">Show other places</button></div>
      <p class="small muted">Show other places keeps your picks and swaps the rest for places you have not seen yet.</p></div>`;
  }
  // Make my trip unique: five questions, then options grouped by area.
  // In the Itinerary, options the trip already has (added since the list was made) drop out.
  const uqHave = u => new Set(u.mode === "trip" && st.trip ? st.trip.days.flatMap(d => d.stops.map(s => s.name)).concat((st.trip.uniqueAdds || []).map(x => x.text)) : []);
  function uqOpts(u) { if (!u.res) return []; const have = uqHave(u); return u.res.options.concat(u.ai.list).filter(o => !have.has(o.name)); }
  function uqPanel(mode) {
    const u = st.uq; if (!u || u.mode !== mode) return "";
    if (mode === "trip" && (u.trip !== st.trip || !st.trip || st.trip.cruise)) { st.uq = null; return ""; } // the trip changed: start fresh
    const Q = RT.UNIQUE_QUESTIONS, head = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Make my trip unique</h2><button class="btn ghost" data-act="uqClose">Close</button></div>`;
    if (!u.res) {
      const q = Q[u.step], opts = q.id === "reach" ? RT.UNIQUE_REACH[mode] : q.options;
      const body = q.text ? `<input type="text" id="uqNotes" data-uq="notes" value="${esc(u.a.notes)}" placeholder="Optional" autocomplete="off" enterkeyhint="go" aria-label="${esc(q.title)}">`
        : `<div class="chips">${opts.map(([k, l]) => `<button class="chip" data-act="uqAns" data-q="${q.id}" data-k="${k}" aria-pressed="${q.multi ? u.a[q.id].includes(k) : u.a[q.id] === k}">${esc(l)}</button>`).join("")}</div>`;
      return `<div class="card uq" id="uq">${head}<p class="small muted">Question ${u.step + 1} of ${Q.length}</p><h3 class="uq-q">${esc(q.title)}</h3>${q.hint ? `<p class="small muted">${esc(q.hint)}</p>` : ""}${body}
        <div class="row uq-nav">${u.step ? `<button class="btn ghost" data-act="uqBack">Back</button>` : ""}<button class="btn" data-act="uqNext">${u.step === Q.length - 1 ? "Show my options" : "Next"}</button></div></div>`;
    }
    const n = u.picks.size, P = AIS.AI[AIS.aiProvider(st.profile)];
    const hoursTxt = h => h == null ? "" : h < 0.75 ? "under an hour" : `about ${Math.round(h)} hour${Math.round(h) === 1 ? "" : "s"}`;
    const opt = o => { const on = u.picks.has(o.id), kind = o.kind === "experience" ? "Only-here experience" : o.ai ? "Place suggested by the AI" : "Place";
      const far = o.hours != null ? (mode === "trip" ? `, ${hoursTxt(o.hours)} from your hotel` : o.ai ? `, ${hoursTxt(o.hours)} from home` : "") : "";
      return `<div class="uq-opt ${o.kind} ${o.ai ? "ai" : ""} ${on ? "picked" : ""}"><div class="grow"><b class="uq-name">${esc(o.name)}</b>${o.ai ? ` ${aiTag(o.aiBy)}` : ""}<div class="small muted">${kind}${far}${o.address && o.kind === "place" ? ` · ${esc(o.address)}` : ""}</div>
        <ul class="small">${o.why.map(w => `<li>${esc(w)}</li>`).join("")}</ul>${o.ai ? `<p class="small lvl WARN">UNVERIFIED: the AI suggested this. Check that it exists, its hours, and access before you go.</p>` : ""}</div>
        <button class="btn ${on ? "" : "ghost"}" data-act="uqPick" data-id="${esc(o.id)}" aria-pressed="${on}">${on ? "Picked" : "Pick"}</button></div>`; };
    const have = uqHave(u), live = o => !have.has(o.name);
    const groups = u.res.groups.map(g => ({ ...g, options: g.options.filter(live) })).filter(g => g.options.length), aiList = u.ai.list.filter(live);
    const grp = g => `<div class="uq-group"><h3>${esc(g.dest.name)}</h3><p class="small muted">Stay in ${esc(g.dest.base[0])}${mode === "plan" && g.hours != null ? `, ${hoursTxt(g.hours)} from home` : ""}</p>${g.options.map(opt).join("")}</div>`;
    const ai = !AIS.aiReady(st.profile) ? "" : u.ai.busy ? `<p class="small muted">Asking ${esc(P.short)} for more ideas…</p>` : u.ai.err ? `<p class="small lvl WARN">${esc(u.ai.err)}</p>`
      : aiList.length ? `<div class="uq-group uq-ai"><h3>Ideas from ${esc(P.short)} ${aiTag(aiList[0].aiBy)}</h3><p class="small muted">Written by an AI model with your key. Each one is UNVERIFIED.</p>${aiList.map(opt).join("")}</div>` : "";
    const total = uqOpts(u).length;
    return `<div class="card uq" id="uq">${head}
      <p class="small muted">${total} options for your answers. Tap <b>Pick</b> on the ones you want. </p><div class="row"><button class="btn ghost" data-act="uqRestart">Change my answers</button></div>
      ${groups.length ? groups.map(grp).join("") : `<p class="small">No catalog options fit these answers within reach${st.trip && st.trip.fly && mode === "trip" ? " of this fly-and-drive trip" : ". Try a wider answer to How far"}.${AIS.aiReady(st.profile) ? "" : " With an AI key in Settings, the AI can suggest more."}</p>`}${ai}
      <div class="row" style="margin-top:8px"><button class="btn" data-act="${mode === "plan" ? "uqBuild" : "uqAdd"}" ${n ? "" : "disabled"}>${mode === "plan" ? "Build my unique trip" : "Add my picks to the trip"}${n ? ` (${n})` : ""}</button></div>
      ${mode === "plan" ? `<p class="small muted">The area with the most picks becomes your base. Picks within a day trip of it join the itinerary; any others are listed on the itinerary page.</p>` : `<p class="small muted">Places go to your free days first, then to the days with the fewest stops. Experiences join the trip's list of unique experiences.</p>`}</div>`;
  }
  // Bookings, confirming, road checks, and fuel are the traveler's own, so they never go to the AI as problems.
  const OWN_CHECKS = new Set(["booking", "confirm", "road closed", "road check", "fuel range"]);
  const aiCanFix = f => f.level !== "INFO" && !OWN_CHECKS.has(f.check);
  // The plan check on the itinerary: the count of confirmed places, then each finding with its fixes.
  function planCheck(t) {
    const all = st.findings, f = all.filter(x => !RT.isOverridden(t, x)), over = all.filter(x => RT.isOverridden(t, x));
    const errs = f.filter(x => x.level === "ERROR").length, warns = f.filter(x => x.level === "WARN").length;
    // Each Fix label is a trial run, worked out once per render and skipped while the app is busy.
    const labels = new Map(st.busy ? [] : f.map(x => [x, x.level === "INFO" ? "" : RT.quickFixLabel(t, x, st.profile, st.routes)])), fixLabel = x => labels.get(x) || "", simple = f.filter(x => fixLabel(x) && x.check !== "fuel range").length;
    const aiOn = AIS.aiReady(st.profile), aiName = AIS.AI[AIS.aiProvider(st.profile)].short;
    const findRow = x => { const k = esc(RT.findingKey(x)), lab = fixLabel(x);
      return `<div class="finding ${x.level}"><div class="grow"><span class="lvl ${x.level}">${x.level}</span>${esc(x.day)} | ${esc(x.check)}: ${esc(x.msg)}</div>${x.level === "INFO" ? "" : `<div class="row finding-act noprint">${x.check === "booking" ? `<button class="btn ghost" data-act="go" data-t="budget">Open the booking checklist</button>` : ""}${lab ? `<button class="btn ghost" data-act="qfix" data-k="${k}" ${st.busy ? "disabled" : ""}>${esc(lab)}</button>` : ""}<button class="btn ghost" data-act="override" data-k="${k}" title="Keep it as it is. The plan check stops counting it; Undo brings it back.">Override</button></div>`}</div>`; };
    const fixBar = st.busy || (!errs && !warns && !st.aiUndo) ? "" : `<div class="row fixbar noprint">${simple > 1 ? `<button class="btn" data-act="fixAll">Fix all simple problems (${simple})</button>` : ""}${aiOn && f.some(aiCanFix) ? `<button class="btn ${simple > 1 ? "ghost" : ""}" data-act="aiFix">Fix the problems with AI (${esc(aiName)})</button>` : ""}${t.createdBy === "ai" && errs ? `<button class="btn ghost" data-act="scheduleAI">Let the app schedule it</button>` : ""}${st.aiUndo && st.aiUndo.after === t ? `<button class="btn ghost" data-act="aiUndo">Undo the AI fix</button>` : ""}</div>
      ${!aiOn && errs ? `<p class="small muted">With an AI key in Settings, the AI can try to fix these problems for you. <button class="btn small ghost" data-act="go" data-t="settings">Set it up in Settings</button></p>` : ""}`;
    const routed = t.days.filter(d => st.routes[d.date]).length;
    const status = st.busy ? `<p class="muted">${esc(st.busy)}</p>` : `<p class="small ${errs ? "lvl ERROR" : warns ? "lvl WARN" : "ok"}">${errs ? `${errs} problem${errs > 1 ? "s" : ""} to fix` : warns ? `${warns} thing${warns > 1 ? "s" : ""} to look at` : "Plan checks out"}${over.length ? ` (${over.length} overridden)` : ""}${routed ? `; drive times checked for ${routed} of ${t.days.length} days` : "; drive times are estimates (Tools, Check drive times)"}.</p>`;
    const seen = RT.confirmCount(t), places = seen.places ? `<p class="small muted">${seen.confirmed} of ${seen.places} places confirmed open in the 30 days before the trip.</p>` : "";
    return `${status}${places}
        ${fixBar}
        ${f.map(findRow).join("")}
        ${over.length ? `<details class="more"><summary>${over.length} overridden</summary>${over.map(x => `<div class="finding over"><div class="grow"><span class="lvl">OVERRIDDEN</span>${esc(x.day)} | ${esc(x.check)}: ${esc(x.msg)}</div><div class="row finding-act noprint"><button class="btn ghost" data-act="unoverride" data-k="${esc(RT.findingKey(x))}">Undo</button></div></div>`).join("")}</details>` : ""}`;
  }
  // After an edit that must not rebuild the page: check again and redraw only the plan check.
  function recheck() { runCheck(); const box = $("#planCheck"); if (box && st.trip) box.innerHTML = planCheck(st.trip); persist(); }
  function vTrip() {
    const t = st.trip;
    if (!t) return `<h1>Trip</h1><div class="card"><p>No trip yet. Answer three questions and pick a destination, or open a saved trip file.</p><div class="row"><button class="btn" data-act="go" data-t="interview">Plan a trip</button><label class="btn ghost">Load trip file<input type="file" accept=".json,application/json" data-act="loadTrip" hidden></label></div></div>`;
    const near = t.base ? RT.nearbyDestinations(t, RT_CATALOG, st.profile).slice(0, 6) : [];
    const hasFree = t.days.some(RT.isFreeDay);
    RT.markLegacyAI(t);
    const aiStops = t.days.reduce((k, d) => k + d.stops.filter(s => s.ai).length, 0), aiDays = t.days.filter(d => d.ai).length;
    const legacyAI = !!t.aiLegacy, who = aiWho(t);
    const aiLegend = aiStops || aiDays || legacyAI ? `<div class="card ai-legend"><p style="margin:0">${aiTag(who.join("; "))} ${legacyAI ? "This trip was drafted by an AI model before the app marked AI items one by one: treat every stop as AI-written. Everything it wrote is UNVERIFIED: check names, addresses, hours, and prices before you go."
      : `marks what an AI model wrote with your key${who.length ? ` (${esc(who.join("; "))})` : ""}: ${aiStops} stop${aiStops === 1 ? "" : "s"}${aiDays ? ` and ${aiDays} day plan${aiDays === 1 ? "" : "s"}` : ""}. Everything it wrote is UNVERIFIED: check names, addresses, hours, and prices before you go.`}</p></div>` : "";
    let n = 0;
    return `<h1>${esc(t.name)}${t.createdBy === "ai" ? ` ${aiTag(t.aiBy)}` : ""}</h1>
      ${aiLegend}
      ${st.tripHint ? `<div class="hint noprint"><div><b>Your trip is drafted and checked.</b> Tap <b>Edit</b> on any stop to change it, or add a stop with the search box under each day. When it looks right, go on to the next steps, or use <b>Next</b> at the bottom of the page:
        <div class="row" style="margin-top:8px"><button class="btn small" data-act="go" data-t="navigate">4 Navigate: driving links</button><button class="btn small ghost" data-act="go" data-t="weather">5 Weather &amp; Roads: forecast</button><button class="btn small ghost" data-act="go" data-t="budget">6 Budget &amp; Booking: costs</button></div></div><button class="btn ghost small" data-act="hideTripHint">Got it</button></div>` : ""}
      <div class="card noprint"><div class="row">
        <button class="btn" data-act="saveTrip">Save trip file</button>
        <button class="btn ghost" data-act="itinerary">Download itinerary</button>
        <label class="btn ghost">Load trip file<input type="file" accept=".json,application/json" data-act="loadTrip" hidden></label>
        ${t.cruise ? "" : `<button class="btn ghost" data-act="uqOpen">Make my trip unique</button>`}
        <details class="more inline"><summary>Tools</summary><div class="row" style="margin-top:8px">
          <button class="btn small ghost" data-act="check">Check plan</button>
          <button class="btn small ghost" data-act="routeAll">Check drive times</button>
          <button class="btn small ghost" data-act="retime" ${Object.keys(st.routes).length ? "" : "disabled"}>Re-time from drive times</button>
          <button class="btn small ghost" data-act="print">Print</button>
          <button class="btn small warn" data-act="clearTrip">Clear trip</button></div></details></div>
        <div id="planCheck">${planCheck(t)}</div>
      </div>
      ${uqPanel("trip")}
      ${tripExperiences(t)}
      ${fishingOn() && fishLinks(t.states || []) ? `<div class="card fish-card"><h2 style="margin-top:0">${icon("fishing", "ico big")} Fishing license</h2><p class="fish-license">Buy it online from the state's wildlife agency: ${fishLinks(t.states || [])}</p><p class="small muted">Rules, ages, seasons, and fees differ by state, and national parks can set their own fishing rules. Check before you cast.</p></div>` : ""}
      ${hasFree && near.length ? `<div class="card noprint"><h2 style="margin-top:0">Free days: add a day trip</h2><p class="small muted">Within reach of ${esc(t.base.addr)}. Tap one to fill your free days with its best stops.</p><div class="chips">${near.map(x => `<button class="chip" data-act="addDest" data-id="${x.dest.id}">${esc(x.dest.name)} <span class="small muted">(${x.hours < 1 ? "under an hour" : `about ${Math.round(x.hours)} h`} away)</span></button>`).join("")}</div></div>` : ""}
      ${recCard()}
      ${t.days.map((d, di) => { const r = st.routes[d.date]; return `<div class="card">
        <div class="row dayhead" style="justify-content:space-between"><div class="row"><span class="shield" aria-hidden="true"><small>DAY</small>${di + 1}</span><h2 style="margin:0">Day ${di + 1} | ${U.dayLabel(d.date)}${d.ai ? ` ${aiTag(t.aiBy)}` : ""}</h2></div>
        ${r ? `<span class="small muted">${Math.round(r.legs.reduce((a, l) => a + l.meters, 0) / 1609.344)} mi, ${(sec => RT.cushion(st.profile.rules) ? `${driveText(sec)}` : `${(sec / 3600).toFixed(1)} h of driving`)(r.legs.reduce((a, l) => a + l.seconds, 0))}</span>` : ""}</div>
        <input type="text" data-tripbind="days.${di}.title" value="${esc(d.title)}" aria-label="Day title">
        ${d.stops.map((s, si) => { const shown = !(di > 0 && si === 0); if (shown) n++; const leg = !(r && si > 0 && r.legs[si - 1]) ? "" : RT.cushion(st.profile.rules) ? ` · drive from the last stop: ${driveText(r.legs[si - 1].seconds)}` : ` · ${legText(r.legs[si - 1].seconds)} drive from the last stop`; return stopLine(s, di, si, n, shown, leg); }).join("")}
        ${roadBox(d, di)}
        <div class="row noprint" style="margin-top:8px"><input type="text" id="add-${di}" placeholder="Add a stop: place name or address"><button class="btn small" data-act="addStop" data-d="${di}">Search</button></div><div id="addres-${di}"></div>
      </div>`; }).join("")}
      <div class="row noprint"><button class="btn ghost" data-act="addDay">Add a day</button></div>`;
  }

  // ---------- navigate ----------
  const CAL_NOTE = "The calendar file holds every timed stop, plus a reminder for each open booking deadline. After a change, download and import it again: each stop keeps its own event ID, so a calendar app can match it to the event it already has. Delete by hand the events of stops you removed or bookings you finished, and any events you imported from version 0.8.6 or earlier.";
  // Waze takes one destination, so each detour point is a link of its own, ahead of the stop.
  const wazeVia = (s, attrs = "") => (s.via || []).length ? `Go this way first: ${s.via.map(v => `<a href="${esc(RT.wazeLink(v).url)}"${attrs}>${esc(v.name)}</a>`).join(", ")}. Then ` : "";
  function vNavigate() {
    const t = st.trip; if (!t) return noTrip();
    return `<h1>Navigate</h1>
      <div class="card"><h2>Google Maps, one route per day</h2><p class="small muted">Opens the full day with every stop in order. Days over 9 waypoints split into parts (Google Maps app limit). Tap Start for voice navigation.</p>
      <ul>${t.days.map((d, i) => { const L = RT.dayLinks(d); return L.map((u, k) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">Day ${i + 1}, ${U.dayLabel(d.date)}: ${esc(d.title)}${L.length > 1 ? ` (part ${k + 1} of ${L.length})` : ""}</a></li>`).join(""); }).join("")}</ul></div>
      <div class="card"><h2>Waze, one link per stop</h2><p class="small muted">Waze links take one destination. Waze may choose another road than the plan, so a stop with a <b>Go this way</b> point has a link to that point first. Tap the next link when you arrive. "(search)" opens an address search; confirm the result.</p>
      <ol style="padding-left:20px">${RT.allStops(t).map(({ day, s }) => { const w = RT.wazeLink(s); return `<li>${wazeVia(s, ` target="_blank" rel="noopener"`)}<a href="${esc(w.url)}" target="_blank" rel="noopener">${esc(s.name)}</a> <span class="small muted">${U.dayLabel(day.date)}${w.search ? " (search)" : ""}</span></li>`; }).join("")}</ol></div>
      <div class="card noprint"><h2>Downloads and sharing</h2><div class="row">
        <button class="btn" data-act="share">Share links</button>
        <button class="btn ghost" data-act="dlIcs">Calendar (.ics)</button>
        <button class="btn ghost" data-act="dlCsv">My Maps stops (.csv)</button>
        <button class="btn ghost" data-act="dlKml">Route layers (.kml)</button>
        <button class="btn ghost" data-act="dlLinks">Links sheet (.html)</button></div>
        <p class="small muted">${CAL_NOTE}</p>
        <p class="small muted">Google My Maps: create a map, import the CSV for pins, then import each day's KML as its own layer to draw the driving routes (check drive times first: <button class="btn small ghost" data-act="routeAll">Check drive times</button>). The Google Maps phone app does not show My Maps routes, so use the links above on the road.</p></div>`;
  }
  const noTrip = () => `<div class="card"><p>There is no trip yet. Plan one, then come back to this step.</p><div class="row"><button class="btn" data-act="go" data-t="interview">Plan a trip</button><label class="btn ghost">Load trip file<input type="file" accept=".json,application/json" data-act="loadTrip" hidden></label></div></div>`;

  // ---------- weather and roads ----------
  function vWeather() {
    const t = st.trip; if (!t) return noTrip();
    const states = tripStates().map(a => RT_STATE_BY_ABBR[a]).filter(Boolean);
    const overnights = []; t.days.forEach(d => { const s = d.stops[d.stops.length - 1]; if (s.lat != null && s.lat !== "") overnights.push([d, s]); });
    return `<h1>Weather and road watch</h1>
      <div class="card"><div class="row"><button class="btn" data-act="weather">Check live weather and alerts</button><span class="small muted">National Weather Service, free. Forecasts reach about 7 days ahead; check again 48 hours before you leave and each morning.</span></div>
      ${st.weather.length ? st.weather.map(w => `<div class="finding ${w.alerts.length ? "WARN" : "INFO"}"><strong>${esc(w.day)} | ${esc(w.stop)}</strong><br>${w.forecast.map(esc).join("<br>")}<br>${w.alerts.length ? `<span class="lvl WARN">ALERTS</span>${w.alerts.map(esc).join("; ")}` : "No active alerts"} · <a href="${esc(w.page)}" target="_blank" rel="noopener">forecast page</a></div>`).join("") : ""}</div>
      <div class="card"><h2>Road conditions by state</h2><ul>${states.map(s => `<li><a href="${esc(s.roads)}" target="_blank" rel="noopener">${esc(s.name)} road conditions</a>${s.roads !== s.fhwa ? ` · <a href="${esc(s.fhwa)}" target="_blank" rel="noopener">FHWA page</a>` : ""}</li>`).join("")}
        <li><a href="https://www.nps.gov/planyourvisit/alerts.htm" target="_blank" rel="noopener">National Park Service alerts and closures</a></li></ul>
        <p class="small muted">State links go to official Federal Highway Administration pages, which link to each state's 511 or DOT site.</p></div>
      <div class="card"><h2>Forecast pages for each overnight</h2><ul>${overnights.map(([d, s]) => `<li><a href="${esc(RT.services.forecastPage(s.lat, s.lon))}" target="_blank" rel="noopener">${esc(U.dayLabel(d.date))}: ${esc(s.name)}</a></li>`).join("")}</ul></div>`;
  }

  // ---------- budget and booking ----------
  const bookInfo = x => `<span class="booktag ${x.state}">${x.label}</span> ${esc([x.byText, x.cancelText].filter(Boolean).join(" "))}`;
  function bookRow(x) {
    const s = x.s, link = /^https?:\/\//i.test(s.booking_url || ""), [cd, ct] = x.cancel.split("T"), at = `${x.di}.${x.si}`;
    const what = x.type === "hotel" ? `Hotel: ${esc(s.name)}, night of ${U.dayLabel(x.d.date)}` : `${esc(s.name)}, ${U.dayLabel(x.d.date)}${s.timed_entry ? ` (entry ${U.hm12(s.timed_entry)})` : ""}`;
    const go = link || x.type === "hotel" ? `<a class="booklink" href="${esc(link ? s.booking_url : RT.lodgingSearchUrl(st.profile.lodging.brand, s.address))}" target="_blank" rel="noopener">${x.type !== "hotel" ? "book" : link ? "book or search" : "search hotels"}</a>` : "";
    return `<li data-book="${at}"><div class="bookrow"><label><input type="checkbox" class="bookbox" ${s.booked ? "checked" : ""}><span>${what}</span></label>${go}</div>
      <div class="small bookinfo">${bookInfo(x)}</div>
      <details class="more"><summary>Dates</summary><div class="row">
        <div class="bookdate" data-datebook="book_by">${dateSel("Book by", s.book_by, x.d.date)}</div>
        <div class="bookdate" data-datebook="cancel_by">${dateSel("Free cancellation ends", cd, x.d.date)}${timeSel("At this time (optional)", "timebook", at, ct, { optional: true })}</div></div></details></li>`;
  }
  function vBudget() {
    const t = st.trip; if (!t) return noTrip();
    const b = RT.budget(t, st.profile, st.routes); const over = b.total[1] - b.cap;
    return `<h1>Budget and booking</h1>
      <div class="card"><h2>Budget estimate</h2><div class="tablewrap"><table><tr><th>Category</th><th>Low</th><th>High</th><th>Basis</th></tr>
      ${b.lines.map(l => `<tr><td>${l[0]}</td><td>${money(l[1])}</td><td>${money(l[2])}</td><td class="small muted">${esc(l[3])}</td></tr>`).join("")}
      <tr><th>Total</th><th>${money(b.total[0])}</th><th>${money(b.total[1])}</th><td class="small">${b.routed ? "routed miles" : `estimated miles <button class="btn small ghost" data-act="routeAll">Check drive times</button>`}</td></tr></table></div>
      <p class="${over > 0 ? "lvl WARN" : "small"}">${over > 0 ? `High estimate is ${money(over)} over your ${money(b.cap)} cap.` : `Within your ${money(b.cap)} cap.`}</p>
      <p class="small muted">Estimates only. Replace with real hotel rates and admission prices before you book.</p></div>
      <div class="card"><h2>Booking checklist</h2><p class="small muted">You book. The app never reserves or pays. Tick each one when it is booked. Under <b>Dates</b>, set when to book by and when free cancellation ends.</p><ul class="booklist">
      ${RT.bookingItems(t).map(bookRow).join("")}
      ${fishingOn() && fishLinks(t.states || []) ? `<li class="fish-license small"><div class="bookrow"><input type="checkbox" class="bookbox" data-license="1" aria-label="Fishing license bought" ${t.fishing_license === true ? "checked" : ""}><span>Buy online: ${fishLinks(t.states || [])}</span></div></li>` : ""}</ul>
      <div class="row"><button class="btn ghost" data-act="dlIcs">Calendar (.ics) with reminders</button></div><p class="small muted">${CAL_NOTE}</p>
      <p class="small muted">To add a booking link, open the itinerary, tap <b>Edit</b> on the stop, and fill in <b>Booking link</b>. <button class="btn small ghost" data-act="go" data-t="trip">Open the itinerary</button></p></div>`;
  }

  // ---------- tracker ----------
  function vTracker() {
    const v = st.profile.visited.length;
    return `<h1>50-state tracker</h1><div class="card"><div class="row" style="justify-content:space-between"><strong>${v} of 50 visited</strong><span class="small muted">Gold outline: in the current trip</span></div>
      <div class="bar" aria-hidden="true"><i style="width:${v * 2}%"></i></div><p class="small muted">A state counts as visited when you made a planned stop or stayed overnight there. Tap to toggle.</p>${statesGrid(true)}
      ${st.trip ? `<div class="row" style="margin-top:10px"><button class="btn" data-act="markDone">Trip completed: mark its states visited</button></div>` : ""}</div>`;
  }

  // ---------- feedback ----------
  // Testers answer here. "Open on GitHub" fills in the repository's tester feedback
  // form (.github/ISSUE_TEMPLATE/tester-feedback.yml): GitHub fills each form field
  // from the URL parameter named after the field's id. Nothing is sent until the
  // tester presses Create on GitHub. Home is never included.
  function deviceText() {
    const ua = navigator.userAgent || "", d = device();
    const where = window.pywebview ? "desktop window" : d.installed ? "home-screen app" : "browser";
    const browser = /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "browser";
    const kind = d.ios ? (/iPhone/.test(ua) ? "iPhone" : "iPad") : d.android ? (/Mobile/.test(ua) ? "Android phone" : "Android tablet") : /Windows/.test(ua) ? "Windows computer" : /Mac/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux computer" : "computer";
    return `${kind}, ${browser} (${where})`;
  }
  const FB_FIELDS = [["task", "What were you trying to do?", "For example, plan a long weekend near the coast"], ["liked", "What worked well?", ""], ["problems", "What was confusing or did not work?", ""], ["ideas", "What would you add or change?", "A feature, a destination, a lighthouse we missed"]];
  const fbTrip = () => st.fb.includeTrip && st.trip ? `${st.trip.name}, ${Math.max(0, st.trip.days.length - 1)} nights` : "";
  function fbParams() {
    const f = st.fb, clip = (x, n = 1000) => { x = String(x || "").trim(); return x.length > n ? x.slice(0, n) + " (shortened)" : x; };
    const first = (f.task || f.problems || f.ideas || f.liked || "Tester feedback").trim().split("\n")[0].slice(0, 60);
    const out = [["template", "tester-feedback.yml"], ["title", `[Feedback]: ${first}`], ["device", clip(f.device || deviceText(), 120)], ["version", APP_VERSION],
      ["task", clip(f.task)], ["ease", f.ease ? `${f.ease} of 5` : ""], ["liked", clip(f.liked)], ["problems", clip(f.problems)], ["ideas", clip(f.ideas)], ["trip", fbTrip()]];
    return out.filter(([, v]) => v);
  }
  RT.feedbackUrl = () => `${REPO}/issues/new?` + fbParams().map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  function fbText() {
    const f = st.fb, ans = x => (x || "").trim() || "(no answer)";
    return [`# Road Trip Planner feedback`, ``, `Date: ${new Date().toISOString().slice(0, 10)}`, `Device: ${f.device || deviceText()}`, `App version: ${APP_VERSION}`, fbTrip() ? `Trip: ${fbTrip()}` : "", ``,
      `## What were you trying to do?`, ans(f.task), ``, `## How easy was it? (1 hard, 5 easy)`, f.ease ? `${f.ease} of 5` : "(no answer)", ``,
      `## What worked well?`, ans(f.liked), ``, `## What was confusing or did not work?`, ans(f.problems), ``, `## What would you add or change?`, ans(f.ideas), ``].filter((x, i, a) => x !== "" || a[i - 1] !== "").join("\n");
  }
  function vFeedback() {
    const f = st.fb; if (!f.device) f.device = deviceText();
    const ease = [1, 2, 3, 4, 5].map(n => `<button class="ease-btn" data-act="fbEase" data-fb-ease="${n}" aria-pressed="${String(f.ease) === String(n)}">${n}<span class="small">${["", "Hard", "", "Okay", "", "Easy"][n]}</span></button>`).join("");
    return `<div class="pagehead">${icon("feedback", "ico big")}<h1>Give feedback</h1></div>
      <div class="card"><p>Testing the app? Tell us what worked and what got in the way. Short answers are fine, and any question can be skipped.</p>
      ${FB_FIELDS.slice(0, 1).map(([k, l, ph]) => field(l, `<textarea rows="2" data-fb="${k}" placeholder="${esc(ph)}">${esc(f[k])}</textarea>`)).join("")}
      <div class="field"><label>How easy was it? (1 hard, 5 easy)</label><div class="ease" role="group" aria-label="Ease, 1 to 5">${ease}</div></div>
      ${FB_FIELDS.slice(1).map(([k, l, ph]) => field(l, `<textarea rows="3" data-fb="${k}" placeholder="${esc(ph)}">${esc(f[k])}</textarea>`)).join("")}
      <div class="row">${field("Device and browser", `<input type="text" data-fb="device" value="${esc(f.device)}">`)}${field("App version", `<input type="text" value="${APP_VERSION}" readonly>`)}</div>
      <label class="row"><input type="checkbox" data-fb="includeTrip" ${f.includeTrip ? "checked" : ""}> Include the trip I am planning (destination and number of nights only, never your home)</label>
      <div class="row" style="margin-top:12px"><button class="btn" data-act="fbGithub">Open on GitHub</button><button class="btn ghost" data-act="fbSave">Save as a file</button><button class="btn ghost" data-act="fbCopy">Copy text</button></div>
      <p class="small muted">Open on GitHub fills in the tester form on a new page; check it and press Create there. Posting needs a free GitHub account. No account? Tap Save as a file and send it to the person who asked you to test. GitHub pages are public, so leave out your address and booking numbers.</p></div>
      <div class="card"><h2 style="margin-top:0">More ways to help</h2><ul class="links">
        <li><a href="${REPO}/discussions/categories/ideas" target="_blank" rel="noopener">Share an idea or talk it through</a> <span class="small muted">GitHub Discussions</span></li>
        <li><a href="${REPO}/issues/new?template=suggest-improvement.yml" target="_blank" rel="noopener">Suggest an improvement</a></li>
        <li><a href="${REPO}/issues/new?template=bug-report.yml" target="_blank" rel="noopener">Report a problem</a></li>
        <li><a href="${REPO}" target="_blank" rel="noopener">See the project on GitHub</a></li></ul></div>`;
  }

  // ---------- settings ----------
  // One provider is in use at a time; each keeps its own key and model in this browser.
  function aiSettings(p) {
    const k = AIS.aiProvider(p), P = AIS.AI[k], claude = k === "anthropic";
    const keyPath = claude ? "profile.aiKey" : `profile.aiKeys.${k}`, modelPath = claude ? "profile.aiModel" : `profile.aiModels.${k}`;
    const keyVal = claude ? p.aiKey : (p.aiKeys || {})[k] || "", modelVal = claude ? p.aiModel : (p.aiModels || {})[k] || "";
    const host = u => u.replace(/^https:\/\//, "").replace(/\/.*$/, "");
    return `<div class="card" id="aiCard"><h2>Optional AI itineraries</h2><p class="small muted">Skip this unless you want an AI model to write custom itineraries and ideas for Make my trip unique. Everything else in the app works without it. Anything an AI model writes is marked <span class="tag ai">AI</span> on screen and in saved files.</p>
      ${field("AI provider", `<select data-bind="profile.aiProvider" data-rescore="1">${Object.entries(AIS.AI).map(([id, x]) => `<option value="${id}" ${id === k ? "selected" : ""}>${esc(x.label)}${AIS.aiReady({ ...p, aiProvider: id }) ? " (key saved)" : ""}</option>`).join("")}</select>`)}
      <ol class="steps-list small"><li>Create an account at <a href="${P.signup}" target="_blank" rel="noopener">${host(P.signup)}</a>.</li>
        <li>Make a key on the <a href="${P.keyUrl}" target="_blank" rel="noopener">${esc(P.keyPage)}</a>, then paste it below.</li></ol>
      <p class="small muted">The key stays in this browser and is sent only to ${P.host}. The provider bills usage to the account that owns the key. Anyone who can use this browser can read a saved key, so save one only on your own device. Backups never include keys.</p>
      ${field(`${esc(P.short)} API key`, `<input type="password" data-bind="${keyPath}" value="${esc(keyVal)}" autocomplete="off">`)}
      ${field("Model", `<input type="text" data-bind="${modelPath}" value="${esc(modelVal)}" placeholder="${esc(P.model)}">`)}
      <p class="small muted">${claude ? "" : `Leave Model empty to use ${esc(P.model)}, the model the provider recommended when this version was made (October 2026). `}Model names change; the provider's own model list has the current ones.</p></div>`;
  }
  function vSettings() {
    const p = st.profile;
    return `<h1>Settings</h1>${vDevices()}
      ${aiSettings(p)}
      <div class="card"><h2>Vehicle and drive times</h2>
      <div class="row">${field("Miles on a full tank (0 to skip)", num("profile.vehicle.rangeMiles", p.vehicle.rangeMiles, 'min="0" max="2000" step="10"'))}
      ${field("Drive time cushion (%)", num("profile.rules.cushionPct", p.rules.cushionPct, 'min="0" max="50" step="1"'))}</div>
      <p class="small muted">With the miles on a full tank, the plan check warns when a stretch without a fuel stop passes 85 percent of them, counting from a full tank at the start of the trip.</p>
      <p class="small muted">Routed drive times have no traffic data. A cushion adds that percent to each routed drive in the plan and in the plan check, never to the miles; 10 is a good start. Saved plans keep their times until you tap <b>Re-time from drive times</b> under Tools on the itinerary.</p></div>
      <div class="card"><h2>Place search and routing</h2><p class="small muted">Both are free public services. No sign-up or account is needed, and you can leave both boxes empty.</p>
      ${field("Contact email for place search (optional)", `<input type="email" data-bind="profile.contactEmail" value="${esc(p.contactEmail || "")}" placeholder="Leave empty unless you search a lot">`)}
      <p class="small muted">No sign-up: this is not an account. OpenStreetMap asks people who make large numbers of searches to include an email so its volunteers can reach them if there is a problem. Planning a trip is a light load. If you fill it in, it is sent only with place searches to OpenStreetMap.
        <a href="https://operations.osmfoundation.org/policies/nominatim/" target="_blank" rel="noopener">Place search usage policy</a> · <a href="https://nominatim.org/release-docs/latest/api/Search/" target="_blank" rel="noopener">What the email is for</a></p>
      ${field("Routing server (optional)", `<input type="url" data-bind="profile.osrmUrl" value="${esc(p.osrmUrl || "")}" placeholder="https://router.project-osrm.org">`)}
      <p class="small muted">Leave empty to use the free public OSRM demo server. It is for light use and has no traffic data. To use your own OSRM server, paste its address. <a href="https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy" target="_blank" rel="noopener">Demo server usage policy</a></p></div>
      <div class="card"><h2>Your data</h2><p class="small muted">Everything stays in this browser. Back it up or move it to another device with a file.</p>
      <div class="row"><button class="btn" data-act="backup">Back up all data</button><label class="btn ghost">Restore from file<input type="file" accept=".json,application/json" data-act="restore" hidden></label><button class="btn warn" data-act="reset">Erase all data</button></div></div>
      <div class="card"><h2>About</h2><p class="small">Road Trip Planner, open source (MIT). Map data © OpenStreetMap contributors. Routing by OSRM. Weather from the National Weather Service. Destination details change: verify hours, prices, and closures before you travel.</p></div>`;
  }

  // ---------- actions ----------
  // `note(found)` adds a line under the answer: found is true when the search listed places.
  // An answer that arrives after a newer search in the same box is dropped (lesson L-029).
  const searchSeq = {};
  async function searchInto(q, targetSel, onPick, note = () => "") {
    const box = $(targetSel); if (!q.trim()) return;
    const n = searchSeq[targetSel] = (searchSeq[targetSel] || 0) + 1, stale = () => searchSeq[targetSel] !== n || !box.isConnected;
    box.innerHTML = `<p class="muted small">Searching…</p>`;
    try {
      const res = await RT.services.geocode(q);
      if (stale()) return;
      if (!res.length) { box.innerHTML = note(false) || `<p class="small">No match. Try adding the city and state.</p>`; return; }
      box.innerHTML = `<div class="results">${res.map((r, i) => `<button data-pick="${i}">${esc(r.label)}</button>`).join("")}</div>${note(true)}`;
      box.querySelectorAll("[data-pick]").forEach(b => b.onclick = () => onPick(res[+b.dataset.pick]));
    } catch (e) { if (stale()) return; box.innerHTML = `<p class="small lvl WARN">Place search is unavailable (${esc(e.message)}). You can still type an address; links will use it.</p>${note(false)}`; }
  }
  // Home is a town in the United States. A cruise port outside it typed there ("Georgetown,
  // Cayman Islands") gets a button that opens Cruise Day with that port.
  // Ports in US territories (Puerto Rico, the US Virgin Islands) are US homes. When the US
  // search did find places ("Naples", "Victoria"), the offer shows only if the text also
  // names the port's country ("Nassau, Bahamas").
  const US_CC = new Set(["us", "pr", "vi", "gu", "as", "mp"]);
  const plain = x => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const homePortNote = q => found => {
    const port = RT.matchPort(q, RT_PORTS); if (!port || US_CC.has(port.cc)) return "";
    if (found) { // the country must be named apart from the port's own name ("Naples" alone names a Florida town)
      let rest = ` ${plain(q)} `; [port.name, port.name.split(" (")[0], port.name.split(", ")[0], ...(port.aka || [])].map(plain).filter(Boolean).sort((a, b) => b.length - a.length).forEach(n => { rest = rest.replace(` ${n} `, " "); });
      if (!rest.includes(` ${plain(port.country)} `)) return ""; }
    return `<p class="small">${found ? "Looking for the cruise port? " : "Road trips start from a town in the United States. "}<b>${esc(port.name)}</b> is a cruise port on the list.</p>
      <button class="btn" data-act="homePortDay" data-k="${esc(port.id)}">Plan a day ashore in ${esc(port.name)}</button>`;
  };

  // A rough zone from the day's first located stop (RT.dayTZ); a weather check supplies the exact zone.
  function stampTZ(trip) { trip.days.forEach(d => { if (!d.tz) { const z = RT.dayTZ(d); if (z) d.tz = z; } }); }

  // A trip the checker cannot read (a damaged file) shows one error instead of a blank page.
  function runCheck() { if (!st.trip) return;
    try { RT.tidyStops(st.trip); RT.markLegacyAI(st.trip); stampTZ(st.trip); st.findings = RT.checkTrip(st.trip, st.profile, st.routes); }
    catch (e) { st.findings = [{ level: "ERROR", day: "", date: "", check: "file", msg: `the plan check could not read this trip (${e.message}). Open a saved trip file, or Clear trip under Tools.`, subject: "" }]; } }
  function setHome(h) { st.profile.home = h; st.recs = []; toast(`Starting from ${h.label}`); render(); }
  // After a draft: routed drive times, then re-timed stops, in one pass. Fails soft offline.
  // The routed drive from home to a destination's base, or null (fly-and-drive, no home, offline).
  async function homeRoute(dest) {
    const h = st.profile.home; if (!dest || dest.fly || h.lat == null) return null;
    toast("Checking the drive from home…");
    try { return await RT.services.routeOverview([h.lat, h.lon], [dest.base[1], dest.base[2]]); } catch (e) { return null; }
  }
  // Name each overnight on a long drive after the nearest town (one lookup per point).
  // Async steps work on one trip (t). When the traveler opens or clears a trip meanwhile,
  // the step stops, touches nothing, and clears its own busy message.
  const moved = (t, msg) => { if (st.trip === t) return false; if (st.busy === msg) { st.busy = ""; render(); } return true; };
  // Returns the number named, or -1 when the trip changed meanwhile.
  async function nameOvernights(t = st.trip) {
    if (!t) return 0;
    const pts = new Map(); t.days.forEach(d => d.stops.forEach(s => { if (RT.isUnnamedOvernight(s) && s.lat != null && s.lat !== "") (pts.get(s.address) || pts.set(s.address, []).get(s.address)).push(s); }));
    const msg = "Finding the overnight town…"; let n = 0;
    for (const [, list] of pts) {
      st.busy = msg; render();
      let town = ""; try { town = await RT.services.townAt(list[0].lat, list[0].lon); } catch (e) { /* stays a point to name by hand */ }
      if (moved(t, msg)) return -1;
      if (town) { list.forEach(s => { const was = s.name; RT.nameOvernight(s, town, st.profile); RT.renameInOverrides(t, was, s.name); }); n++; }
    }
    st.busy = ""; runCheck(); render();
    return n;
  }
  // Returns false when the trip changed meanwhile.
  async function routeAndRetime(t = st.trip) {
    if (!t) return false;
    let ok = 0, skip = 0;
    for (const d of t.days) {
      const msg = `Checking drive times for ${U.dayLabel(d.date)}…`; st.busy = msg; render();
      let r = null; try { r = await routeFor(d); ok++; } catch (e) { skip++; }
      if (moved(t, msg)) return false;
      if (r) st.routes[d.date] = r;
    }
    if (ok) t.days.forEach(d => { if (RT.retimeDay(d, st.routes[d.date], st.profile.rules)) RT.alignDriveDay(d, st.profile); });
    st.busy = ""; runCheck(); render();
    toast(ok ? `Drive times checked for ${ok} day(s)${skip ? `; ${skip} skipped (a stop without a location, or offline)` : ""}` : "Could not reach the routing service; times are estimates for now");
    return true;
  }
  // One build of each kind at a time: a second tap while the first is still working does
  // nothing. App builds and AI requests are separate kinds, and an AI request stops
  // waiting after three minutes, so neither can block the other.
  const running = new Set();
  const oneBuild = (kind, fn) => async (...a) => { if (running.has(kind)) { toast("Still working on the last request…"); return; } running.add(kind); try { return await fn(...a); } finally { running.delete(kind); } };

  // The route of a day, or an error when the day changed while the router was working: an
  // old answer never replaces the route of the day as it is now.
  async function routeFor(d) { const sig = RT.stopSig(d), r = await RT.services.routeDay(d); if (RT.stopSig(d) !== sig) throw new Error("the day changed"); return r; }
  // Route and re-time only the days that changed. Fails soft offline.
  async function routeDays(idx) {
    const t = st.trip; let ok = 0;
    for (const i of idx) { const d = t && t.days[i]; if (!d) continue; try { const r = await routeFor(d); if (st.trip !== t) return ok; st.routes[d.date] = r; RT.retimeDay(d, r, st.profile.rules); ok++; } catch (e) { /* stays an estimate */ } }
    if (idx.length && st.trip === t) { runCheck(); render(); }
    return ok;
  }
  const addedNote = (n, days, ok) => `Added ${n} pick${n === 1 ? "" : "s"}${days ? (ok ? "; drive times re-checked" : "; drive times stay estimates until the routing service can be reached") : ""}`;
  // Bring the interview into view below the header, which stays on screen on tablets.
  const uqScroll = () => { const el = $("#uq"); if (!el) return; const top = document.querySelector(".top"), sticky = top && getComputedStyle(top).position === "sticky" ? top.offsetHeight : 0;
    window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - sticky - 8)); };
  const uqNotesRead = () => { const f = $("#uqNotes"); if (f && st.uq) st.uq.a.notes = f.value; };
  function uqResults() {
    const u = st.uq;
    const ctx = u.mode === "trip" ? { trip: st.trip } : { nights: +st.nights, month: st.month || +st.startDate.slice(5, 7) };
    u.res = RT.uniqueOptions(st.profile, RT_CATALOG, u.a, ctx);
    render();
    if (AIS.aiReady(st.profile)) uqAsk(u);
  }
  // AI ideas join the catalog options when the traveler has a key; nothing is sent otherwise.
  async function uqAsk(u) {
    const p = st.profile, n = u.n, trip = u.mode === "trip" ? st.trip : null;
    const at = trip ? RT.tripAnchor(trip) : p.home.lat != null ? [p.home.lat, p.home.lon] : null;
    const maxH = p.rules.maxDriveHours, span = Math.max(1, Math.floor(+st.nights / 2)), xy = at ? ` (${at[0].toFixed(3)}, ${at[1].toFixed(3)})` : "";
    let hours, where;
    if (trip) { hours = u.a.reach === "near" ? RT.CITY_REACH_H : RT.dayReachH(p); where = `within about ${hours} hours' drive of ${trip.base ? trip.base.addr : "the trip's stops"}${xy}`; }
    else { hours = u.a.reach === "home" ? maxH : u.a.reach === "trip" ? maxH * span : Infinity; where = at && isFinite(hours) ? `within about ${hours} hours' drive of ${p.home.label}${xy}` : `anywhere in the United States reachable by car${at ? ` from ${p.home.label}${xy}` : ""}`; }
    const skip = (trip ? trip.days.flatMap(d => d.stops.map(s => s.name)) : []).concat(u.res.options.map(o => o.name));
    u.ai = { busy: true, list: [], err: "" }; render();
    try {
      const list = await AIS.aiUnique(p, u.a, { where, skip });
      if (st.uq !== u || u.n !== n) return; // closed or restarted meanwhile
      list.forEach(o => { o.hours = at ? U.estDriveHours(at, [o.lat, o.lon]) : null; });
      u.ai = { busy: false, list: list.filter(o => !skip.includes(o.name) && (o.hours == null || !isFinite(hours) || o.hours <= hours * 1.5)), err: "" };
    } catch (e) { if (st.uq !== u || u.n !== n) return; u.ai = { busy: false, list: [], err: `AI ideas are not available right now (${e.message}). The catalog options still work.` }; }
    render();
  }

  const actions = {
    go: el => setTab(el.dataset.t),
    uqOpen: () => { const mode = st.tab === "trip" && st.trip ? "trip" : "plan"; st.uqN = (st.uqN || 0) + 1; st.uq = { mode, trip: mode === "trip" ? st.trip : null, step: 0, a: RT.uniqueDefaults(mode), res: null, picks: new Set(), ai: { busy: false, list: [], err: "" }, n: st.uqN }; render(); uqScroll(); },
    uqClose: () => { st.uq = null; render(); },
    uqAns: el => { const u = st.uq; if (!u) return; const q = el.dataset.q, k = el.dataset.k, Q = RT.UNIQUE_QUESTIONS.find(x => x.id === q);
      if (Q && Q.multi) { const a = u.a[q], i = a.indexOf(k); i >= 0 ? a.splice(i, 1) : a.push(k); } else u.a[q] = k; render(); },
    uqBack: () => { const u = st.uq; if (u && u.step > 0) { uqNotesRead(); u.step--; render(); } },
    uqNext: () => { const u = st.uq; if (!u) return; uqNotesRead(); if (u.step < RT.UNIQUE_QUESTIONS.length - 1) { u.step++; render(); } else uqResults(); },
    uqRestart: () => { const u = st.uq; if (!u) return; st.uqN++; Object.assign(u, { step: 0, res: null, picks: new Set(), ai: { busy: false, list: [], err: "" }, n: st.uqN }); render(); },
    uqPick: el => { const u = st.uq; if (!u) return; const id = el.dataset.id; u.picks.has(id) ? u.picks.delete(id) : u.picks.add(id); render(); },
    uqBuild: oneBuild("build", async () => {
      const u = st.uq; if (!u) return; const picks = uqOpts(u).filter(o => u.picks.has(o.id)); if (!picks.length) return;
      const t0 = st.trip, base = RT.uniqueBase(picks, RT_CATALOG), route = await homeRoute(base);
      if (st.uq !== u || st.trip !== t0) return; // closed, or another trip opened meanwhile
      const t = RT.buildUnique(st.profile, RT_CATALOG, picks, st.startDate, +st.nights, { route });
      if (!t) { toast("Could not build a trip from those picks"); return; }
      st.trip = t; st.routes = {}; st.weather = []; st.open = new Set(); st.uq = null; st.tripHint = false;
      runCheck(); setTab("trip"); if (await nameOvernights(t) < 0 || !(await routeAndRetime(t))) return;
      toast(`Built around ${t.base.addr} with your picks${t.leftOut ? `; ${t.leftOut.length} could not join (listed under Unique experiences)` : ""}`);
    }),
    uqAdd: async () => {
      const u = st.uq, t = st.trip; if (!u || !t || u.trip !== t || t.cruise) { st.uq = null; render(); return; } const picks = uqOpts(u).filter(o => u.picks.has(o.id)); if (!picks.length) return;
      const res = RT.addUnique(t, picks, RT_CATALOG); res.days.forEach(i => delete st.routes[t.days[i].date]);
      st.uq = null; runCheck(); render(); const ok = await routeDays(res.days); toast(addedNote(res.added.length, res.days.length, ok));
    },
    qfix: el => { const t = st.trip, x = st.findings.find(f => RT.findingKey(f) === el.dataset.k); if (!t || !x || st.busy) return;
      if (x.check === "lodging") { nameOvernights(t).then(n => { if (n >= 0) toast(n ? "Overnight town named" : "Could not name the town right now (offline?). Type it with Edit."); }); return; }
      if (x.check === "fuel range") { addFuel(x); return; }
      const changed = RT.quickFix(t, x, st.profile, st.routes);
      if (changed && x.check === "continuity") delete st.routes[x.date];
      runCheck(); render(); toast(changed ? "Fixed" : "That one needs a change by hand: tap Edit on the stop, or use Override"); },
    fixAll: () => { const t = st.trip; if (!t || st.busy) return; let n = 0, named = false;
      for (let pass = 0; pass < 3; pass++) { const list = RT.checkTrip(t, st.profile, st.routes).filter(f => f.check !== "fuel range" && !RT.isOverridden(t, f) && RT.quickFixLabel(t, f, st.profile, st.routes));
        let moved = 0; list.forEach(f => { if (f.check === "lodging") { named = true; return; } if (RT.quickFix(t, f, st.profile, st.routes)) { moved++; if (f.check === "continuity") delete st.routes[f.date]; } });
        n += moved; if (!moved) break; }
      runCheck(); render(); if (named) nameOvernights(t);
      toast(n ? `Fixed ${n} problem${n === 1 ? "" : "s"}` : named ? "Naming the overnight towns…" : "Nothing left that the app can fix by itself"); },
    override: el => { const t = st.trip; if (!t) return; t.overrides = [...new Set([...(t.overrides || []), el.dataset.k])]; render(); toast("Overridden. Undo it under the overridden list."); },
    unoverride: el => { const t = st.trip; if (!t) return; t.overrides = (t.overrides || []).filter(k => k !== el.dataset.k); if (!t.overrides.length) delete t.overrides; render(); },
    aiFix: oneBuild("ai", () => aiFix(false)),
    aiUndo: () => { const u = st.aiUndo; if (!u || u.after !== st.trip) return; st.trip = u.trip; st.routes = u.routes; st.aiUndo = null; st.uq = null; runCheck(); render(); toast("Back to your plan before the AI fix"); },
    scheduleAI: oneBuild("build", async () => { const t0 = st.trip; if (!t0) return; const own = RT_CATALOG.find(d => d.id === t0.destId);
      const route = await homeRoute(own); if (st.trip !== t0) return; // another trip opened meanwhile
      const t = RT.scheduleTrip(st.profile, RT_CATALOG, t0, { route }); if (!t) { toast("No places with locations to schedule"); return; }
      st.aiUndo = { trip: t0, routes: st.routes, after: t }; st.trip = t; st.routes = {}; st.uq = null; runCheck(); render();
      if (await nameOvernights(t) < 0 || !(await routeAndRetime(t))) return; toast(`Scheduled by the app around ${t.base.addr}${t.leftOut ? `; ${t.leftOut.length} AI place${t.leftOut.length === 1 ? "" : "s"} did not fit (listed under Unique experiences)` : ""}`); }),
    leftOk: () => { if (st.trip) { delete st.trip.leftOut; render(); } },
    recPick: el => { const r = recState(), n = el.dataset.n; if (r.picked.has(n)) r.picked.delete(n); else r.picked.set(n, RT.bestDayFor(st.trip)); render(); },
    recMore: () => { const { pool } = recView(), r = st.rec; r.shown.forEach(n => { if (!r.picked.has(n)) r.seen.add(n); });
      const res = RT.recommendNext(pool, new Set(r.picked.keys()), r.seen, r.size); r.shown = res.list.map(c => c.name);
      if (res.wrapped) { r.seen = new Set(); toast("That is every place within reach. The list starts again."); } render(); },
    recAddPicked: async () => {
      const r = recState(), t = st.trip; if (!r.picked.size) return; const { pool } = recView(), days = new Set(); let n = 0;
      pool.filter(c => r.picked.has(c.name)).forEach(c => { const di = Math.min(t.days.length - 1, Math.max(0, r.picked.get(c.name) | 0)); if (RT.addPlace(t, di, c)) { days.add(di); n++; } });
      days.forEach(i => delete st.routes[t.days[i].date]); r.picked.clear(); r.shown = null; runCheck(); render();
      const ok = await routeDays([...days]); toast(addedNote(n, days.size, ok));
    },
    homeSearch: () => searchInto($("#homeQ").value, "#homeResults", r => { const ab = r.state && RT_STATE_BY_NAME[r.state.toLowerCase()]; setHome({ label: [r.label.split(",")[0].trim(), ab ? ab.abbr : r.state].filter(Boolean).join(", "), lat: r.lat, lon: r.lon, state: r.state }); }, homePortNote($("#homeQ").value)),
    homePortDay: el => { const p = RT_PORTS.find(x => x.id === el.dataset.k); if (!p) return; const c = st.profile.cruise; c.portId = p.id; c.place = null; c.typed = ""; setTab("cruise"); toast(`${p.name}: add the ship's times`); },
    homeClear: () => { st.profile.home = { label: "", lat: null, lon: null, state: "" }; st.recs = []; render(); },
    locateMe: async () => {
      toast("Asking this device for its location…");
      let pos; try { pos = await RT.services.myPosition(); } catch (e) { toast(`Could not get a location: ${e.message}. Type your town instead.`); return; }
      let home = { label: `Near ${pos.lat.toFixed(2)}, ${pos.lon.toFixed(2)}`, lat: pos.lat, lon: pos.lon, state: "" };
      try { home = await RT.services.reverse(pos.lat, pos.lon); } catch (e) { /* keep the coordinates; the town name is a nicety */ }
      setHome(home);
    },
    interest: el => { const k = el.dataset.k, a = st.profile.interests; const i = a.indexOf(k); i >= 0 ? a.splice(i, 1) : a.push(k); el.setAttribute("aria-pressed", String(i < 0)); st.recs = []; if (st.tab === "destinations" && !st.profile.cruise.on) render(); else if ($("#cruiseOut")) { $("#cruiseOut").innerHTML = cruiseOut(); persist(); } else { const box = $("#fishPlan"); if (box) box.innerHTML = fishPlan(st.profile); persist(); } },
    pace: el => { RT.applyPace(st.profile, el.dataset.k); st.details = true; st.recs = []; render(); toast(`${RT.PACE[el.dataset.k].label} pace set`); },
    comfort: el => { RT.applyComfort(st.profile, el.dataset.k, +st.nights); st.details = true; render(); toast(`${RT.COMFORT[el.dataset.k].label}: budget cap now ${money(st.profile.rules.budgetCap)}`); },
    toggleState: el => { const a = st.profile.visited, s = el.dataset.s, i = a.indexOf(s); i >= 0 ? a.splice(i, 1) : a.push(s); st.recs = []; render(); },
    findDest: async () => { const f = $("[data-bind='profile.destCity']"); if (f) st.profile.destCity = f.value; if (st.profile.home.lat == null) { toast("Tell the app where you start: type your town or tap Use my location"); const q = $("#homeQ"); if (q) q.focus(); return; } st.recs = []; await resolveCity(); setTab("destinations"); },
    startOver: () => { st.recs = []; setTab("interview"); },
    findPorts: async () => {
      if (cruiseLooking) return; // a lookup is already on its way
      const c = st.profile.cruise, f = $("[data-bind='profile.cruise.typed']"); if (f) c.typed = f.value;
      const typed = (c.typed || "").trim();
      if (!c.portId && typed && !(c.place && c.place.q === typed)) await cruiseFind();
      if (!cruisePort()) { if (!(c.place && c.place.missing)) toast("Pick your port from the list, or type it and tap Find"); return; }
      setTab("destinations");
    },
    cruiseFind: () => cruiseFind(),
    costPortDel: el => { const g = el.dataset.g, c = st.profile.cruiseCost; c[g] = c[g].filter(x => x !== el.dataset.k); costPortsShow(g); },
    costUseFare: el => { const v = st.profile.cruiseCost.checks[el.dataset.k], f = $("[data-cost=fare]"); if (!(RT.typedNum(v) > 0)) { toast("Type the fare you found first"); return; }
      st.profile.cruiseCost.fare = v; if (f) f.value = v; costRefresh(); toast(`Fare set to ${money2(+v)}`); },
    costDetails: () => { st.details = true; setTab("interview"); },
    costRetry: () => { costFailed = ""; costRoute(); },
    costSave: () => costSave(),
    costReading: el => costReading(el),
    costRemove: el => { if (!confirmBox("Remove this sailing and its fare readings?")) return; st.profile.cruiseShortlist = st.profile.cruiseShortlist.filter(x => x.id !== el.dataset.id); costRefresh(); },
    cruiseUse: el => {
      const port = cruisePort(); if (!port) return;
      const t = RT.portTrip(st.profile, port, cruiseOpts(), cruiseDate(), el.dataset.plan); if (!t) return;
      st.trip = t; st.routes = {}; st.weather = []; st.open = new Set(); st.tripHint = false; st.uq = null;
      runCheck(); setTab("trip");
    },
    build: oneBuild("build", async el => {
      const r = st.recs[+el.dataset.i]; if (!r) return;
      const t0 = st.trip, route = await homeRoute(r.dest);
      if (st.trip !== t0) return; // a trip file was opened meanwhile
      const t = st.trip = RT.draftTrip(st.profile, r.dest, st.startDate, +st.nights, RT_CATALOG, { route }); st.routes = {}; st.weather = []; st.open = new Set(); st.uq = null;
      let hide = false; try { hide = localStorage.getItem(HINT_TRIP) === "hide"; } catch (e) { }
      st.tripHint = !hide;
      runCheck(); setTab("trip");
      if (await nameOvernights(t) >= 0) await routeAndRetime(t);
    }),
    addDest: el => { const near = RT.nearbyDestinations(st.trip, RT_CATALOG, st.profile).find(n => n.dest.id === el.dataset.id); const n = RT.fillFreeDays(st.trip, st.profile, near); if (!n) { toast("No free day left to fill"); return; } st.trip.days.forEach(d => { if (d.title.startsWith("Day trip")) delete st.routes[d.date]; }); runCheck(); render(); toast(`Added ${n} day trip${n > 1 ? "s" : ""} to ${near.dest.name}`); },
    toggleStop: el => { const k = `${el.dataset.d}-${el.dataset.s}`; st.open.has(k) ? st.open.delete(k) : st.open.add(k); render(); },
    fbEase: el => { st.fb.ease = st.fb.ease === el.dataset.fbEase ? "" : el.dataset.fbEase; render(); },
    fbGithub: () => { const u = RT.feedbackUrl(); const cut = ["task", "liked", "problems", "ideas"].some(k => (st.fb[k] || "").trim().length > 1000); window.open(u, "_blank", "noopener"); toast(cut ? "GitHub opened. Long answers were shortened there; Save as a file keeps every word." : "GitHub opened in a new tab. Check the form and press Create."); },
    fbSave: () => download(`road-trip-planner-feedback-${new Date().toISOString().slice(0, 10)}.md`, fbText(), "text/markdown"),
    fbCopy: async () => { try { await navigator.clipboard.writeText(fbText()); toast("Feedback copied. Paste it into an email or message."); } catch (e) { toast("Copy is blocked here. Use Save as a file instead."); } },
    hideTripHint: () => { st.tripHint = false; try { localStorage.setItem(HINT_TRIP, "hide"); } catch (e) { } render(); },
    buildAI: oneBuild("ai", async el => { const r = st.recs[+el.dataset.i]; await aiBuild(r.dest); }),
    aiOpen: oneBuild("ai", async () => { const notes = prompt("Describe the trip you want (places, pace, must-sees):") || ""; await aiBuild(null, notes); }),
    stopOpen: el => markStop(el, "open"), stopClosed: el => markStop(el, "closed"), stopReset: el => markStop(el, ""),
    addVia: el => { const di = +el.dataset.d, si = +el.dataset.s, t = st.trip, d = t.days[di], s = d.stops[si], box = $(`#via-${di}-${si}`);
      searchInto(box.value, `#viares-${di}-${si}`, r => { if (st.trip !== t || !d.stops.includes(s)) return; s.via = [...(s.via || []), { name: r.label.split(",").slice(0, 2).join(","), lat: r.lat, lon: r.lon }]; viaChanged(di); }); },
    delVia: el => { const di = +el.dataset.d, s = st.trip.days[di].stops[+el.dataset.s]; s.via.splice(+el.dataset.n, 1); if (!s.via.length) delete s.via; viaChanged(di); },
    roadOpen: el => { const k = `road-${el.dataset.d}`; st.open.has(k) ? st.open.delete(k) : st.open.add(k); render(); },
    roadAdd: el => { const di = +el.dataset.d, road = $(`#road-${di}`).value.trim(), src = $(`#roadsrc-${di}`).value.trim(); if (!road) { toast("Type the road's name first"); return; }
      if (src && !/^https?:\/\//i.test(src)) { toast("A source link starts with https://"); return; }
      const d = st.trip.days[di]; d.road_notes = [...(d.road_notes || []), { road, status: $(`#roadst-${di}`).value, source: src, checked: new Date().toISOString() }]; st.open.delete(`road-${di}`); runCheck(); render(); },
    roadFresh: el => { roadNote(el).checked = new Date().toISOString(); runCheck(); render(); },
    roadFlip: el => { const n = roadNote(el); n.status = n.status === "closed" ? "open" : "closed"; n.checked = new Date().toISOString(); runCheck(); render(); },
    roadDel: el => { const d = st.trip.days[+el.dataset.d]; d.road_notes.splice(+el.dataset.n, 1); if (!d.road_notes.length) delete d.road_notes; runCheck(); render(); },
    check: () => { runCheck(); render(); },
    routeAll: async () => { const t = st.trip; let ok = 0, skip = 0; for (const d of t.days) { st.busy = `Routing ${U.dayLabel(d.date)}…`; render(); try { const r = await routeFor(d); if (st.trip !== t) return; st.routes[d.date] = r; ok++; } catch (e) { skip++; } } st.busy = ""; runCheck(); render(); toast(`Routed ${ok} day(s)${skip ? `, skipped ${skip} (missing coordinates or offline)` : ""}`); },
    retime: () => { let n = 0; st.trip.days.forEach(d => { if (RT.retimeDay(d, st.routes[d.date], st.profile.rules)) n++; }); runCheck(); render(); toast(n ? `Re-timed ${n} day(s) from routed drive times` : "Tap Check drive times first"); },
    saveTrip: () => download(`${slug(st.trip.name)}.json`, RT.tripJson(st.trip, st.profile), "application/json"),
    clearTrip: () => { if (confirmBox("Clear the current trip?")) { st.trip = null; st.uq = null; st.routes = {}; st.findings = []; st.weather = []; render(); } },
    print: () => window.print(),
    itinerary: () => download(`${slug(st.trip.name)}-itinerary.html`, itineraryHtml(), "text/html"),
    locate: el => { const d = +el.dataset.d, s = +el.dataset.s, stop = st.trip.days[d].stops[s]; searchInto(stop.address || stop.name, `#loc-${d}-${s}`, r => { Object.assign(stop, { lat: r.lat, lon: r.lon }); delete st.routes[st.trip.days[d].date]; render(); }); },
    up: el => move(+el.dataset.d, +el.dataset.s, -1), down: el => move(+el.dataset.d, +el.dataset.s, 1),
    del: el => { const d = st.trip.days[+el.dataset.d]; if (d.stops.length <= 2) { toast("A day needs a start and an end"); return; } d.stops.splice(+el.dataset.s, 1); delete st.routes[d.date]; runCheck(); render(); },
    addStop: el => { const di = +el.dataset.d; searchInto($(`#add-${di}`).value, `#addres-${di}`, r => { const d = st.trip.days[di]; d.stops.splice(d.stops.length - 1, 0, RT.mkStop(r.label.split(",")[0], r.label.split(",").slice(0, 4).join(","), r.lat, r.lon, { type: "Stop" })); delete st.routes[d.date]; runCheck(); render(); }); },
    addDay: () => { const t = st.trip, last = t.days[t.days.length - 1], end = last.stops[last.stops.length - 1]; t.days.push({ date: U.addDays(last.date, 1), title: "New day", tz: last.tz, stops: [RT.copyStop(end), RT.copyStop(end)] }); runCheck(); render(); },
    share: async () => { const text = linksText(); if (navigator.share) { try { await navigator.share({ title: st.trip.name, text }); return; } catch (e) { if (e.name === "AbortError") return; } } location.href = `mailto:?subject=${encodeURIComponent(st.trip.name)}&body=${encodeURIComponent(text.slice(0, 1800))}`; },
    dlIcs: () => { stampTZ(st.trip); download(`${slug(st.trip.name)}.ics`, RT.ics(st.trip), "text/calendar"); },
    dlCsv: () => download(`${slug(st.trip.name)}-mymaps.csv`, RT.csv(st.trip), "text/csv"),
    dlKml: () => { const t = st.trip; let n = 0; const files = t.days.map((d, i) => { const r = st.routes[d.date]; if (r) n++; return { name: `${slug(t.name)}-day${i + 1}.kml`, text: RT.kmlDay(t, i, r), type: "application/vnd.google-earth.kml+xml" }; }); saveFiles(files, n ? "" : " Pins only; tap Check drive times (Itinerary, Tools) for route lines."); },
    dlLinks: () => download(`${slug(st.trip.name)}-links.html`, linksHtml(), "text/html"),
    weather: async () => { st.weather = []; const seen = new Set(); for (const d of st.trip.days) for (const s of d.stops) { if (s.lat == null || s.lat === "") continue; const k = `${d.date}|${(+s.lat).toFixed(2)}|${(+s.lon).toFixed(2)}`; if (seen.has(k)) continue; seen.add(k); st.busy = `Checking ${s.name}…`; try { const w = await RT.services.weatherFor(s.lat, s.lon, d.date); if (w.tz) d.tz = w.tz; st.weather.push({ day: U.dayLabel(d.date), stop: s.name, ...w }); } catch (e) { st.weather.push({ day: U.dayLabel(d.date), stop: s.name, forecast: [`UNVERIFIED: weather service unavailable (${e.message})`], alerts: [], page: RT.services.forecastPage(s.lat, s.lon) }); } render(); } st.busy = ""; runCheck(); render(); },
    markDone: () => { const v = new Set(st.profile.visited); (st.trip.states || []).forEach(s => v.add(s)); st.profile.visited = [...v]; toast("States marked visited"); render(); },
    backup: () => download("road-trip-planner-backup.json", JSON.stringify({ format: "road-trip-planner-backup/1", profile: { ...st.profile, aiKey: "", aiKeys: Object.fromEntries(Object.keys(st.profile.aiKeys || {}).map(k => [k, ""])) }, trip: st.trip, routes: st.routes }, null, 2), "application/json"),
    install: async () => { if (!installEvt) return; const ev = installEvt; installEvt = null; ev.prompt(); try { await ev.userChoice; } catch (e) { } showInstall(); render(); },
    hideInstall: () => { try { localStorage.setItem(HINT, "hide"); } catch (e) { } showInstall(); toast("Install steps are in Settings any time"); },
    reset: () => { if (confirmBox("Erase all saved data in this browser?")) { try { localStorage.removeItem(KEY); } catch (e) { } location.reload(); } }
  };
  const roadNote = el => st.trip.days[+el.dataset.d].road_notes[+el.dataset.n];
  // Only the stop's own line and the plan check change, so an open editor stays as it is.
  function markStop(el, status) {
    const { d, s: si } = el.dataset, s = st.trip.days[+d].stops[+si];
    if (status) { s.status = status; s.checked = todayIso(); } else { delete s.status; delete s.checked; }
    recheck(); $(`#chk-${d}-${si}`).innerHTML = stopCheck(s, +d, +si);
  }
  // A detour changes the road, so that day is routed and timed again.
  function viaChanged(di) { delete st.routes[st.trip.days[di].date]; runCheck(); render(); routeDays([di]).then(ok => { if (!ok) toast("Could not check the new drive time; try Check drive times under Tools"); }); }
  async function addFuel(f) {
    const t = st.trip, spot = () => RT.fuelPoint(t, f, st.profile, st.routes), at = spot(); if (!at) return;
    const msg = "Finding a town for the fuel stop…"; st.busy = msg; render();
    let town = ""; try { town = await AIS.townAt(at.lat, at.lon); } catch (e) { /* the point's coordinates are used */ }
    if (moved(t, msg)) return;
    st.busy = "";
    if (JSON.stringify(spot()) !== JSON.stringify(at)) { runCheck(); render(); toast("The plan changed meanwhile; try again"); return; }
    RT.addFuelStop(t, at, town); delete st.routes[t.days[at.di].date]; st.open = new Set(); runCheck(); render();
    await routeDays([at.di]); if (st.trip === t) toast(`Added a fuel stop${town ? ` near ${town}` : ""}. Pick a station there before you go.`);
  }
  function confirmBox(msg) { return window.confirm(msg); }
  function move(di, si, dir) { const a = st.trip.days[di].stops, j = si + dir; if (j < 0 || j >= a.length) return; [a[si], a[j]] = [a[j], a[si]]; delete st.routes[st.trip.days[di].date]; runCheck(); render(); }

  // An AI trip the plan checker cannot read never replaces the current trip.
  function readable(t) { try { RT.checkTrip(t, st.profile, {}); } catch (e) { throw new Error("the AI answer could not be read as a trip; try again"); } }
  async function aiBuild(dest, notes) {
    const msg = "Asking the AI to draft an itinerary…", t0 = st.trip; st.busy = msg; setTab("trip");
    try { const t = await RT.services.aiDraft(st.profile, dest, st.startDate, +st.nights, notes);
      if (moved(t0, msg)) return; // the traveler opened another trip meanwhile
      readable(t);
      st.trip = t; st.uq = null; st.routes = {}; runCheck(); render(); if (!(await routeAndRetime(t))) return;
      const who = AIS.AI[AIS.aiProvider(st.profile)].short;
      if (st.trip === t && st.findings.some(f => f.level === "ERROR" && !RT.isOverridden(t, f))) { await aiFix(true); return; }
      toast(`${who} draft ready. Everything it wrote is marked AI: verify each item before you book.`); }
    catch (e) { toast(e.message); }
    if (st.busy === msg) st.busy = ""; render();
  }

  /* Fix with AI: the model gets the problems and the measured drive times and rewrites the
     plan; the app routes and checks it again. Undo the AI fix restores the plan before. */
  async function aiFix(auto) {
    const t0 = st.trip; if (!t0) return;
    const before = st.findings.filter(f => aiCanFix(f) && !RT.isOverridden(t0, f)).length, who = AIS.AI[AIS.aiProvider(st.profile)].short;
    const msg = `${auto ? "The draft has problems. " : ""}Asking ${who} to fix ${before} problem${before === 1 ? "" : "s"}…`; st.busy = msg; render();
    try {
      // Problems the traveler overrode are theirs to keep, so the AI never sees them.
      const t = await RT.services.aiFix(st.profile, t0, st.findings.filter(f => aiCanFix(f) && !RT.isOverridden(t0, f)), st.routes);
      if (moved(t0, msg)) return; // the traveler moved on meanwhile
      readable(t);
      st.aiUndo = { trip: t0, routes: st.routes, after: t }; st.trip = t; st.routes = {}; st.busy = ""; runCheck(); render();
      if (await nameOvernights(t) < 0 || !(await routeAndRetime(t))) return;
      const left = st.findings.filter(f => f.level === "ERROR").length;
      toast(left ? `${who} fixed some problems; ${left} still need a change. Try again, Override them, or Let the app schedule it.` : `${who} fixed the plan. Changed places are marked AI; Undo the AI fix brings back the plan before.`);
    } catch (e) { if (st.busy === msg) st.busy = ""; render(); toast(e.message); }
  }

  function linksText() { const t = st.trip; const L = [`${t.name}`, ""]; t.days.forEach((d, i) => RT.dayLinks(d).forEach((u, k, a) => L.push(`Day ${i + 1} ${U.dayLabel(d.date)}${a.length > 1 ? ` part ${k + 1}` : ""}: ${u}`))); return L.join("\n"); }
  function linksHtml() { const t = st.trip; return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t.name)} links</title><body style="font-family:system-ui;max-width:640px;margin:auto;padding:16px"><h1>${esc(t.name)}</h1><h2>Google Maps, one route per day</h2><ul>${t.days.map((d, i) => RT.dayLinks(d).map((u, k, a) => `<li><a href="${esc(u)}">Day ${i + 1}, ${U.dayLabel(d.date)}: ${esc(d.title)}${a.length > 1 ? ` (part ${k + 1})` : ""}</a></li>`).join("")).join("")}</ul><h2>Waze, one link per stop</h2><ol>${RT.allStops(t).map(({ day, s }) => { const w = RT.wazeLink(s); return `<li>${wazeVia(s)}<a href="${esc(w.url)}">${esc(s.name)}</a>${s.ai ? " (AI)" : ""} (${U.dayLabel(day.date)}${w.search ? ", search" : ""})</li>`; }).join("")}</ol></body>`; }
  function itineraryHtml() {
    RT.markLegacyAI(st.trip);
    const t = st.trip, b = RT.budget(t, st.profile, st.routes), states = tripStates().map(a => RT_STATE_BY_ABBR[a]).filter(Boolean);
    const rows = RT.allStops(t).map(({ n, day, s }) => `<tr><td>${n}</td><td>${U.dayLabel(day.date)}</td><td>${U.hm12(s.arrive || s.depart)}</td><td><b>${esc(s.name)}</b>${s.ai ? " (AI)" : ""}${s.checkin ? " (check-in)" : ""}${s.status ? ` (${s.status === "open" ? "confirmed open" : "closed that day"}, checked ${dateText(s.checked)})` : ""}${(s.via || []).length ? `<br>Go this way: ${s.via.map(v => esc(v.name)).join(", then ")}` : ""}</td><td>${esc(s.address)}</td></tr>`).join("");
    const who = aiWho(t), anyAI = t.createdBy === "ai" || t.days.some(d => d.ai || d.stops.some(x => x.ai));
    const aiNote = anyAI ? `<p><b>AI marks:</b> stops marked (AI) were written by an AI model with your key${who.length ? ` (${esc(who.join("; "))})` : ""}${t.createdBy === "ai" ? ", and so was this trip's day-by-day plan" : ""}.${t.aiLegacy ? " This trip was drafted before the app marked AI items one by one, so every stop except home is marked." : ""} They are UNVERIFIED: check names, addresses, hours, and prices before you travel.</p>` : "";
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t.name)}</title>
<body style="font-family:system-ui;max-width:760px;margin:auto;padding:16px;color:#1d2422"><h1>${esc(t.name)}</h1>
<p>${U.dayLabel(t.days[0].date)} to ${U.dayLabel(t.days[t.days.length - 1].date)} | ${t.days.length - 1} nights | about ${b.miles} miles | budget ${money(b.total[0])} to ${money(b.total[1])} (cap ${money(b.cap)})</p>
${aiNote}<h2>Stop-by-stop list</h2><table border="1" cellpadding="5" style="border-collapse:collapse;width:100%;font-size:14px"><tr><th>#</th><th>Day</th><th>Time</th><th>Stop</th><th>Address</th></tr>${rows}</table>
${(() => { const xs = tripExpItems(t); return xs.length ? `<h2>Unique experiences</h2><ul>${xs.map(e => `<li>${esc(e.text)}${e.mine ? " (your pick)" : ""}</li>`).join("")}</ul>` : ""; })()}<h2>Navigation</h2><ul>${t.days.map((d, i) => RT.dayLinks(d).map((u, k, a) => `<li><a href="${esc(u)}">Day ${i + 1} ${esc(d.title)}${a.length > 1 ? ` part ${k + 1}` : ""}</a></li>`).join("")).join("")}</ul>
${fishingOn() && fishLinks(t.states || []) ? `<h2>Fishing licenses</h2><p>Buy online: ${fishLinks(t.states || [])}</p>` : ""}<h2>Weather and road watch</h2><ul>${states.map(s => `<li><a href="${esc(s.roads)}">${esc(s.name)} road conditions</a></li>`).join("")}<li><a href="https://www.nps.gov/planyourvisit/alerts.htm">NPS alerts</a></li>${t.days.map(d => { const s = d.stops[d.stops.length - 1]; return s.lat != null && s.lat !== "" ? `<li><a href="${esc(RT.services.forecastPage(s.lat, s.lon))}">Forecast: ${esc(s.name)} (${U.dayLabel(d.date)})</a></li>` : ""; }).join("")}</ul>
${t.days.some(d => d.road_notes) ? `<h2>Road notes</h2><ul>${t.days.flatMap(d => (d.road_notes || []).map(n => `<li>${U.dayLabel(d.date)}: ${esc(n.road)}, ${n.status}, checked ${new Date(n.checked).toLocaleString("en-US")}${n.source ? ` (<a href="${esc(n.source)}">source</a>)` : ""}</li>`)).join("")}</ul>` : ""}
<h2>Plan check</h2><ul>${(st.findings.length ? st.findings : [{ level: "INFO", day: "", check: "", msg: "No findings at export time" }]).map(f => `<li><b>${RT.isOverridden(t, f) ? "OVERRIDDEN" : f.level}</b> ${esc(f.day)} ${esc(f.check)} ${esc(f.msg)}</li>`).join("")}</ul>
<p style="font-size:12px;color:#666">Planning only; verify hours, prices, and closures before travel. Map data © OpenStreetMap contributors.</p></body>`;
  }

  // ---------- use on a tablet or phone ----------
  const PUBLIC_URL = "https://jbrady0850.github.io/road-trip-planner/";
  const HINT = "rtp:installHint";
  let installEvt = null;
  function device() {
    const ua = navigator.userAgent || "";
    const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const installed = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
    const hosted = /^https?:$/.test(location.protocol) && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    return { ios, android: /Android/i.test(ua), installed, hosted };
  }
  function installSteps(d) {
    if (d.installed) return `<p>Installed on this device. Open <b>Road Trips</b> from your home screen.</p>`;
    if (installEvt) return `<p>Add it to this device for one-tap access and offline use.</p><button class="btn" data-act="install">Install app</button>`;
    if (d.ios) return `<ol class="steps-list"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (a square with an arrow pointing up). On iPad it is at the top right; on iPhone it is at the bottom.</li><li>Tap <b>Add to Home Screen</b>, then tap <b>Add</b>.</li></ol>`;
    if (d.android) return `<ol class="steps-list"><li>Open this page in <b>Chrome</b>.</li><li>Tap the menu button (three dots) at the top right.</li><li>Tap <b>Add to Home screen</b> or <b>Install app</b>, then tap <b>Install</b>.</li></ol>`;
    return `<p>On a computer, click the install button at the right end of the address bar in Chrome or Edge, or bookmark this page.</p>`;
  }
  function showInstall() {
    const box = $("#install"), d = device();
    let dismissed = false; try { dismissed = localStorage.getItem(HINT) === "hide"; } catch (e) { }
    const show = !d.installed && !dismissed && d.hosted && (d.ios || d.android || installEvt);
    box.hidden = !show;
    // One short prompt (a tester's request, 2026-11-01); the full steps stay in Settings > Use on a tablet or phone.
    const how = d.ios ? "In Safari, tap Share, then <b>Add to Home Screen</b>." : "Tap <b>Install app</b>, or use Chrome's three dots menu.";
    box.innerHTML = show ? `<div class="install-line"><strong>Use it like an app.</strong> ${how}</div>${installEvt ? '<button class="btn small" data-act="install">Install app</button>' : ""}<button class="btn ghost small" data-act="hideInstall" aria-label="Hide install tips">Not now</button>` : "";
  }
  function vDevices() {
    const d = device(), here = location.href.split("#")[0].split("?")[0];
    const onPublic = d.hosted && here.startsWith(PUBLIC_URL);
    const addr = d.hosted ? here : PUBLIC_URL;
    const qr = !d.hosted || onPublic ? `<img class="qr" src="qr-app.png" width="160" height="160" alt="QR code for ${esc(PUBLIC_URL)}">` : "";
    return `<div class="card"><h2>Use on a tablet or phone</h2>
      <div class="row" style="align-items:flex-start;gap:16px">${qr}<div style="flex:1;min-width:220px">
      <p>${d.hosted ? "This app runs from this web address. Nothing to download or set up:" : "Open the hosted app in the tablet's web browser. Nothing to download or set up:"}<br><a href="${esc(addr)}">${esc(addr)}</a></p>
      ${qr ? `<p class="small muted">Point the tablet's camera at the code to open it.</p>` : ""}
      <h3>Add it to the home screen</h3>${installSteps(d)}</div></div>
      <p class="small muted">Each device keeps its own trips. To move a trip, use <b>Back up all data</b> below, then <b>Restore from file</b> on the other device. On iPad, the home-screen app and Safari keep separate copies, so plan in the home-screen app.</p></div>`;
  }
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; showInstall(); if (st.tab === "settings") render(); });
  window.addEventListener("appinstalled", () => { installEvt = null; showInstall(); toast("Installed. Open Road Trips from your home screen."); });
  $("#install").addEventListener("click", e => { const el = e.target.closest("[data-act]"); if (el && actions[el.dataset.act]) { e.preventDefault(); actions[el.dataset.act](el); } });

  // ---------- events ----------
  view.addEventListener("click", e => { const el = e.target.closest("[data-act]"); if (el && el.tagName !== "INPUT" && actions[el.dataset.act]) { e.preventDefault(); actions[el.dataset.act](el); } });
  /* The ship's date and times, the all-aboard buffer, and the line save on every input and
     change and refresh only the plan below them. The fields are never rebuilt while the
     traveler sets them: on an Android phone, rebuilding a time box while its picker was
     open put the old time back. */
  const liveCruise = el => { if (!el.value && el.type === "date") return; if (String(getPath(el.dataset.bind) ?? "") === el.value) return;
    setPath(el.dataset.bind, el.value); st.recs = []; const o = $("#cruiseOut"); if (o) o.innerHTML = cruiseOut(); persist(); };
  const fbInput = e => { const el = e.target; if (el.dataset && el.dataset.fb) { st.fb[el.dataset.fb] = el.type === "checkbox" ? el.checked : el.value; persist(); }
    if (el.dataset && el.dataset.uq && st.uq) st.uq.a[el.dataset.uq] = el.value;
    if (el.dataset && (el.dataset.cost || el.dataset.check)) costInput(el);
    if (el.dataset && el.dataset.live) liveCruise(el); };
  view.addEventListener("input", fbInput);
  // A date or time box left empty shows the value the plan still uses.
  view.addEventListener("focusout", e => { const el = e.target; if (!el.dataset || !el.dataset.live || el.value || el.type !== "date") return; el.value = cruiseDate(); });
  // One of the three time dropdowns was picked: save the whole time at once, without rebuilding the page.
  const timeOf = g => { const v = k => g.querySelector(`[data-tpart=${k}]`).value, h = v("h"); if (h === "") return "";
    return `${String(+h % 12 + (v("ap") === "PM" ? 12 : 0)).padStart(2, "0")}:${v("m")}`; };
  function timePicked(sel) {
    const g = sel.closest(".tsel"); if (!g) return; const v = timeOf(g);
    if (g.dataset.timetrip) { const ks = g.dataset.timetrip.split("."), last = ks.pop(), o = ks.reduce((x, k) => x && x[k], st.trip); if (!o || (o[last] || "") === v) return;
      o[last] = v; if (["opens", "closes", "last_entry"].includes(last)) { recheck(); return; } // the drive stays the same
      if (ks[0] === "days") delete st.routes[st.trip.days[+ks[1]].date]; if (last === "timed_entry") recheck(); persist(); return; }
    const path = g.dataset.timebind; if (!path || !v || String(getPath(path) ?? "") === v) return; // a profile time is never blank
    setPath(path, v); if (g.dataset.live) { st.recs = []; const o = $("#cruiseOut"); if (o) o.innerHTML = cruiseOut(); } persist();
  }
  // A day the month does not have becomes the month's last day.
  const clampDay = (m, d) => { if (!m.value || !d.value) return; const [y, mo] = m.value.split("-").map(Number), last = new Date(Date.UTC(y, mo, 0)).getUTCDate(); if (+d.value > last) d.value = String(last); };
  /* A tick or a date on the booking checklist saves at once. Only the line under it changes:
     the row keeps its place and its dropdowns until the page is opened again. */
  function bookPicked(row, el) {
    const [di, si] = row.dataset.book.split(".").map(Number), s = st.trip && st.trip.days[di] && st.trip.days[di].stops[si]; if (!s) return;
    const g = el.closest("[data-datebook]");
    if (!g) { if (el.checked) s.booked = true; else delete s.booked; }
    else {
      const m = g.querySelector("[data-dpart=m]"), d = g.querySelector("[data-dpart=d]"), clock = g.querySelector(".tsel"), k = g.dataset.datebook;
      if (el === m && !m.value) { d.value = ""; if (clock) clock.querySelector("[data-tpart=h]").value = ""; }
      if (m.value && d.value) {
        clampDay(m, d);
        const t = clock ? timeOf(clock) : ""; s[k] = `${m.value}-${d.value}${t ? `T${t}` : ""}`;
      } else delete s[k];
    }
    const x = RT.bookingItems(st.trip).find(i => i.s === s), info = row.querySelector(".bookinfo"); if (info) info.innerHTML = x ? bookInfo(x) : "";
    runCheck(); persist();
  }
  view.addEventListener("change", e => {
    fbInput(e);
    const el = e.target, row = el.closest("[data-book]");
    if (row) { bookPicked(row, el); return; }
    if (el.dataset.cost === "miles" || el.dataset.cost === "milesBack") { costFillMiles(); costRefresh(); return; }
    if (el.closest("[data-costdate]")) { costDatePicked(el); return; }
    if (el.dataset.portadd) { const g = el.dataset.portadd, a = st.profile.cruiseCost[g]; if (el.value && !a.includes(el.value)) a.push(el.value); el.value = ""; costPortsShow(g); return; }
    if (el.dataset.fuel) { const [d, k] = el.dataset.fuel.split("."), s = st.trip.days[+d].stops[+k]; if (el.checked) s.fuel = true; else { delete s.fuel; if (/^fuel$/i.test(s.type || "")) s.type = "Stop"; } recheck(); return; }
    if (el.dataset.license) { if (el.checked) st.trip.fishing_license = true; else delete st.trip.fishing_license; persist(); return; }
    if (el.dataset.tpart) { timePicked(el); return; }
    if (el.dataset.recday != null && st.rec) st.rec.picked.set(el.dataset.recday, +el.value);
    if (el.dataset.where) { const cruise = el.value === "@cruise"; st.profile.cruise.on = cruise; if (!cruise) st.profile.destState = el.value; st.recs = [];
      if (!cruise && st.tab === "destinations" && cityNow()) { render(); resolveCity().then(() => { if (st.tab === "destinations") render(); }); } else render(); }
    if (el.dataset.live) return; // saved by fbInput above, without rebuilding the page
    if (el.dataset.bind && !el.dataset.where) { let v = el.type === "checkbox" ? el.checked : el.type === "number" ? (el.value === "" ? 0 : +el.value) : el.value; if (el.dataset.bind === "month") v = v ? +v : null; setPath(el.dataset.bind, v);
      if (el.dataset.bind === "profile.vehicle.rangeMiles" || el.dataset.bind === "profile.rules.cushionPct") { fixTimes(st.profile); el.value = getPath(el.dataset.bind); runCheck(); } if (el.dataset.rescore || el.dataset.bind === "startDate" || el.dataset.bind === "nights") st.recs = [];
      if (el.dataset.city || (el.dataset.bind === "profile.destState" && cityNow())) { st.recs = []; if (st.tab === "destinations") { render(); resolveCity().then(() => { if (st.tab === "destinations") render(); }); } else if (el.dataset.city) persist(); else render(); }
      else if (el.dataset.rescore) render(); else persist(); }
    if (el.dataset.tripbind) { const ks = el.dataset.tripbind.split("."); const last = ks.pop(); const o = ks.reduce((x, k) => x[k], st.trip); o[last] = el.type === "checkbox" ? el.checked : el.value; if (ks[0] === "days") delete st.routes[st.trip.days[+ks[1]].date]; persist();
      // Another name or address is another place, so what was confirmed no longer counts.
      if ((last === "name" || last === "address") && o.status) { RT.uncheckStop(o); recheck(); const c = $(`#chk-${ks[1]}-${ks[3]}`); if (c) c.innerHTML = stopCheck(o, +ks[1], +ks[3]); toast("This place changed: confirm it again"); } }
    if (el.dataset.act === "loadTrip" || el.dataset.act === "restore") readFile(el);
  });
  view.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.city) { e.preventDefault(); st.profile.destCity = e.target.value; st.recs = []; if (st.tab === "interview") actions.findDest(); else { render(); resolveCity().then(() => { if (st.tab === "destinations") render(); }); } return; }
    if (e.key === "Enter" && !e.isComposing && e.target.matches && e.target.matches("[data-bind='profile.cruise.typed']")) { e.preventDefault(); if (e.repeat) return; if (st.tab === "interview") actions.findPorts(); else cruiseFind(); return; }
    if (e.key === "Enter" && e.target.id === "uqNotes") { e.preventDefault(); actions.uqNext(); return; }
    if (e.key === "Enter" && e.target.id === "homeQ") actions.homeSearch(); if (e.key === "Enter" && /^add-/.test(e.target.id)) actions.addStop({ dataset: { d: e.target.id.slice(4) } }); if ((e.key === "Enter" || e.key === " ") && e.target.matches(".dest[data-act=build]")) { e.preventDefault(); actions.build(e.target); } });
  view.addEventListener("toggle", e => { if (e.target.dataset && e.target.dataset.details) st.details = e.target.open; }, true);
  // Trip files written for the command-line version keep days beside the trip and use snake_case rules.
  function fromCommandLine(j) {
    const map = { max_drive_hours: "maxDriveHours", checkin_target: "checkinTarget", checkin_window_minutes: "checkinWindow", ticket_margin_minutes: "ticketMargin", arrive_before_sunset: "arriveBeforeSunset", cushion_pct: "cushionPct" };
    Object.entries(j.trip.rules || {}).forEach(([k, v]) => { if (map[k]) st.profile.rules[map[k]] = v; });
    const states = new Set();
    j.days.forEach(d => d.stops.forEach(x => { const m = String(x.address || "").match(/,\s*([A-Z]{2})\b/); if (m && RT_STATE_BY_ABBR[m[1]] && x.type !== "Home") states.add(m[1]); }));
    return { name: j.trip.name || "Road Trip", days: j.days, states: [...states], createdBy: "file" };
  }
  function readFile(el) {
    const f = el.files[0]; if (!f) return; const rd = new FileReader();
    rd.onload = () => { try { const j = JSON.parse(rd.result);
      if (j.format === "road-trip-planner-backup/1") { st.profile = Object.assign(RT.defaultProfile(), j.profile); fillGroups(st.profile); RT.tidyCruiseCost(st.profile, RT_CRUISE_COSTS, RT_PORTS); st.trip = j.trip; st.routes = j.routes || {}; toast("Data restored"); }
      else if (j.trip && j.trip.days) { st.trip = j.trip; if (j.rules) Object.assign(st.profile.rules, j.rules); st.routes = {}; toast("Trip loaded"); }
      else if (j.trip && Array.isArray(j.days)) { st.trip = fromCommandLine(j); st.routes = {}; toast("Trip loaded"); }
      else throw new Error("not a trip file");
      fixTimes(st.profile); st.uq = null; runCheck(); setTab("trip"); } catch (e) { toast("Could not read that file: " + e.message); } };
    rd.readAsText(f);
  }

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
  const foot = $("#foot");
  if (foot) {
    foot.querySelector("#ver").textContent = APP_VERSION;
    foot.addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) { e.preventDefault(); setTab(b.dataset.tab); } });
  }
  if (st.trip) runCheck();
  showInstall();
  setTab(st.tab);
})();

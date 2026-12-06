// Coach view: every client's profile and progress. Access is enforced by RLS in
// the database (only users in public.coaches can read other people's rows);
// this page just presents what the database allows.
(function () {
  const { sb, esc, fmtDate, fmtDateY, daysAgo, num, fmtKg, bmiInfo, fetchAll, strengthPoints, lineChart } = window.IH;
  const q = id => document.getElementById(id);
  let me = null, clients = [], logsK = new Map(), logsW = new Map(), selected = null, started = false;

  let toastT;
  function toast(msg, bad) {
    const t = q("toast");
    t.textContent = msg; t.classList.toggle("bad", !!bad); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3500);
  }

  function gate(state, html) {
    q("admMsg").classList.toggle("hidden", !html);
    q("admMsg").innerHTML = html || "";
    q("admLogin").classList.toggle("hidden", state !== "login");
    q("admApp").classList.toggle("hidden", state !== "app");
  }

  if (!sb) {
    gate("config", `<div class="locked-icon">⚙️</div><h3>Backend not connected</h3><p>Add your Supabase Project URL and publishable key to <code>config.js</code>, then reload. The README has step-by-step instructions.</p>`);
    return;
  }

  sb.auth.onAuthStateChange((event, session) => setTimeout(() => handle(session ? session.user : null), 0));

  async function handle(u) {
    if (started && (u && u.id) === (me && me.id)) return;
    started = true;
    me = u;
    q("authBtn").classList.toggle("hidden", !u);
    if (!u) { gate("login"); return; }
    const { data, error } = await sb.from("coaches").select("user_id").eq("user_id", u.id).maybeSingle();
    if (error || !data) {
      gate("denied", `<div class="locked-icon">🔒</div><h3>This account isn't a coach</h3>
        <p>You're logged in as <b>${esc(u.email)}</b>. Coach access is granted from the Supabase SQL Editor (README, step 6).</p>`);
      return;
    }
    gate("app");
    load();
  }

  q("admLogin").addEventListener("submit", async e => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email: q("lEmail").value.trim(), password: q("lPass").value });
    q("lMsg").textContent = error ? (error.message === "Invalid login credentials" ? "Wrong email or password." : error.message) : "";
    q("lMsg").classList.toggle("bad", !!error);
  });
  q("authBtn").addEventListener("click", () => sb.auth.signOut());
  q("admRefresh").addEventListener("click", load);
  q("admSearch").addEventListener("input", renderTable);
  q("dClose").addEventListener("click", () => { selected = null; q("clientDetail").classList.add("hidden"); renderTable(); });
  q("dEx").addEventListener("change", renderDetailStrength);

  const group = rows => rows.reduce((m, r) => (m.get(r.user_id) || m.set(r.user_id, []).get(r.user_id)).push(r) && m, new Map());

  async function load() {
    q("clientTbl").innerHTML = `<tbody><tr><td class="muted">Loading clients…</td></tr></tbody>`;
    try {
      const [profiles, w, k] = await Promise.all([
        fetchAll(() => sb.from("profiles").select("*").neq("id", me.id).order("created_at", { ascending: false })),
        fetchAll(() => sb.from("weight_logs").select("user_id,logged_on,weight_kg").order("logged_on")),
        fetchAll(() => sb.from("workout_logs").select("id,user_id,logged_on,session,exercise,weight_kg,reps,note").order("logged_on").order("id"))
      ]);
      logsW = group(w); logsK = group(k);
      clients = profiles.map(p => summarize(p, logsW.get(p.id) || [], logsK.get(p.id) || []));
      renderStats();
      renderTable();
      if (selected) showClient(selected);
    } catch (err) {
      q("clientTbl").innerHTML = `<tbody><tr><td class="muted">Couldn't load clients: ${esc(err.message)}</td></tr></tbody>`;
    }
  }

  function summarize(p, ws, ks) {
    const startW = ws.length ? num(ws[0].weight_kg) : null;
    const nowW = ws.length ? num(ws[ws.length - 1].weight_kg) : num(p.weight_kg);
    const sessions = new Set(ks.map(r => r.logged_on + "|" + r.session));
    const recent = new Set(ks.filter(r => daysAgo(r.logged_on) <= 30).map(r => r.logged_on + "|" + r.session));
    const lastW = ws.length ? ws[ws.length - 1].logged_on : null;
    const lastK = ks.length ? ks[ks.length - 1].logged_on : null;
    const lastActive = [lastW, lastK].filter(Boolean).sort().pop() || null;
    return {
      p, name: p.full_name || p.email || "Unnamed client", email: p.email || "",
      info: bmiInfo(num(p.height_cm), nowW), startW, nowW,
      sessions: sessions.size, recent: recent.size, lastActive,
      idle: lastActive === null ? Infinity : daysAgo(lastActive)
    };
  }

  function status(c) {
    if (c.idle === Infinity) return `<span class="status s-none">● No logs yet</span>`;
    const ago = c.idle === 0 ? "today" : c.idle === 1 ? "yesterday" : `${c.idle} days ago`;
    if (c.idle <= 7) return `<span class="status s-good">● ${ago}</span>`;
    if (c.idle <= 14) return `<span class="status s-warn">▲ ${ago}</span>`;
    return `<span class="status s-bad">■ ${ago}</span>`;
  }

  function renderStats() {
    const active = clients.filter(c => c.idle <= 7).length;
    const checkIn = clients.filter(c => c.idle > 14).length;
    const workouts = clients.reduce((s, c) => s + c.recent, 0);
    q("admStats").innerHTML = [
      [clients.length, "Clients"], [active, "Active this week"],
      [workouts, "Sessions (30 days)"], [checkIn, "Need a check-in"]
    ].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join("");
  }

  function renderTable() {
    const term = q("admSearch").value.trim().toLowerCase();
    const list = clients
      .filter(c => !term || c.name.toLowerCase().includes(term) || c.email.toLowerCase().includes(term))
      .sort((a, b) => a.idle - b.idle);
    if (!clients.length) {
      q("clientTbl").innerHTML = `<tbody><tr><td class="muted">No clients yet. They appear here as soon as they sign up on the site.</td></tr></tbody>`;
      return;
    }
    q("clientTbl").innerHTML = `<thead><tr><th>Client</th><th>BMI</th><th>Goal</th><th>Weight</th><th>Sessions (30d)</th><th>Last active</th></tr></thead><tbody>` +
      (list.length ? list.map(c => {
        const change = c.startW !== null && c.nowW !== null ? c.nowW - c.startW : null;
        const weight = c.nowW === null ? "–"
          : `${fmtKg(c.nowW)} kg` + (change !== null && c.startW !== c.nowW ? ` <span class="muted">(${change > 0 ? "+" : "−"}${fmtKg(Math.abs(change))})</span>` : "");
        return `<tr class="click${selected === c.p.id ? " sel" : ""}" data-id="${esc(c.p.id)}">
          <td><button class="row-btn" type="button">${esc(c.name)}</button><small>${esc(c.email)}</small></td>
          <td>${c.info ? `${c.info.bmi.toFixed(1)} <span class="muted">${c.info.name}</span>` : '<span class="muted">No profile</span>'}</td>
          <td>${c.info ? c.info.goal : "–"}</td>
          <td>${weight}</td>
          <td>${c.recent}</td>
          <td>${status(c)}</td></tr>`;
      }).join("") : `<tr><td colspan="6" class="muted">No clients match "${esc(term)}".</td></tr>`) + "</tbody>";
    q("clientTbl").querySelectorAll("tr.click").forEach(tr => tr.addEventListener("click", () => {
      showClient(tr.dataset.id);
      q("clientDetail").scrollIntoView({ behavior: "smooth", block: "start" });
    }));
  }

  function showClient(id) {
    const c = clients.find(x => x.p.id === id);
    if (!c) return;
    selected = id;
    renderTable();
    const p = c.p;
    q("clientDetail").classList.remove("hidden");
    q("dName").textContent = c.name;
    q("dSub").textContent = `${c.email} · joined ${fmtDateY(p.created_at.slice(0, 10))}`;
    const stat = (v, l) => `<div><b>${esc(v)}</b><span>${esc(l)}</span></div>`;
    q("dStats").innerHTML =
      stat(c.info ? c.info.bmi.toFixed(1) + " · " + c.info.name : "–", "BMI") +
      stat(c.info ? c.info.goal : "–", "Goal") +
      stat(p.height_cm ? fmtKg(num(p.height_cm)) + " cm" : "–", "Height") +
      stat([p.age ? p.age + " yrs" : null, p.sex === "m" ? "Male" : p.sex === "f" ? "Female" : null].filter(Boolean).join(" · ") || "–", "Age · Sex") +
      stat(p.diet === "veg" ? "Vegetarian" : p.diet === "nonveg" ? "Non-veg" : "–", "Diet") +
      stat(String(c.sessions), "Sessions logged");

    const ws = (logsW.get(id) || []).map(r => ({ d: r.logged_on, y: num(r.weight_kg) }));
    lineChart(q("dWChart"), ws, { unit: "kg", label: `${c.name}: bodyweight`, empty: "No weigh-ins yet." });
    q("dWSum").textContent = ws.length > 1 ? `${fmtKg(ws[0].y)} → ${fmtKg(ws[ws.length - 1].y)} kg` : ws.length ? `${fmtKg(ws[0].y)} kg` : "";

    const ks = logsK.get(id) || [];
    const exs = [...new Set(ks.map(r => r.exercise))].sort();
    q("dEx").innerHTML = exs.length ? exs.map(x => `<option>${esc(x)}</option>`).join("") : `<option value="">No workouts yet</option>`;
    renderDetailStrength();

    const groups = new Map();
    ks.forEach(r => {
      const key = r.logged_on + "|" + r.session;
      if (!groups.has(key)) groups.set(key, { d: r.logged_on, s: r.session, sets: [], note: r.note });
      groups.get(key).sets.push(r);
    });
    const recent = [...groups.values()].reverse().slice(0, 20);
    q("dTbl").innerHTML = recent.length
      ? `<thead><tr><th>Date</th><th>Session</th><th>Sets (kg × reps)</th></tr></thead><tbody>` +
        recent.map(g => `<tr><td>${esc(fmtDate(g.d))}</td><td><span class="chip lime">${esc(g.s)}</span></td>
          <td>${g.sets.map(r => `${esc(r.exercise)} <b>${r.weight_kg != null ? esc(fmtKg(num(r.weight_kg))) + "×" : ""}${esc(r.reps ?? "–")}</b>`).join(" · ")}
          ${g.note ? `<br><span class="muted">${esc(g.note)}</span>` : ""}</td></tr>`).join("") + "</tbody>"
      : `<tbody><tr><td class="muted">No workouts logged yet.</td></tr></tbody>`;
  }

  function renderDetailStrength() {
    if (!selected) return;
    const { unit, points } = strengthPoints(logsK.get(selected) || [], q("dEx").value);
    lineChart(q("dSChart"), points, { unit, label: `Best set per session: ${q("dEx").value}`, empty: "No workouts logged yet.", zeroFloor: true });
  }
})();
